# Hearth Agent 接入指南

Hearth 把后端能力同时暴露为 **REST（OpenAPI 3）** 与 **MCP（Streamable HTTP，JSON-RPC 2.0）**。Agent 不是一个"API Key = 超管"的开关：账号、权限范围、代表谁操作三者分离，按你要求分成三种用途。

## 1. 三种接入方式

| 用途 | 令牌类型 kind | 身份与权限 | 何时用 |
|---|---|---|---|
| **帮助用户操控** | `delegated`（默认） | 令牌属于一个独立的 Agent 账号；消息/操作以 **Agent 账号**署名，同时带 `onBehalfOf = 授权人`；有效权限 = 授权人当前角色 ∩ 令牌 scopes。 | 个人的私人助理：帮你收发消息、建任务、跟进反馈。Agent 不会拿到你的密码。 |
| **设置** | `delegated` + `settings:read` / `settings:write` | 只有管理员能创建这些 scope 的令牌；调用时还要求授权人仍是管理员。可读写站点设置（名称、注册模式、嵌入开关等）。 | 运维助手/自动配置 Agent。平时不给，需要时单发、短有效期。 |
| **Agent 独立账号** | `standalone` | 名字、头像、发言都归 Agent 自己；默认 `user` 角色；按 scopes 限制；可被拉进群/项目。 | 团队机器人、值班助手、公共巡检 Bot。 |

> 三者的创建入口都在 Web：**设置 → Agent 接入**（管理员还可在管理后台查看全部 Agent）。令牌明文只显示一次，数据库仅存哈希；可随时撤销；创建/撤销写审计日志。

默认的 `chat:write` 只能做"授权人本来能做的"聊天操作：`delegated` 令牌不能读授权人不在的群，也不能以自己的身份越权。管理员不能通过 API 读取他人私聊。

**Scopes**

| Scope | 含义 |
|---|---|
| `chat:read` / `chat:write` | 会话、消息、群成员的读取 / 发送与管理 |
| `users:read` | 搜索用户（加群/加项目成员用） |
| `feedback:read` / `feedback:write` | 反馈、评论、投票、转任务 |
| `forum:write` | 发帖、回帖 |
| `projects:read` / `projects:write` | 项目、任务、成员、项目↔群绑定 |
| `settings:read` / `settings:write` | 站点设置（仅 admin 可授予，且需 delegated admin 调用） |
| `admin:users` | 预留给管理员用户管理（v1 需管理员令牌） |

## 2. 创建 Agent 与令牌

1. 登录 Web → **设置 → Agent 接入** → 新建 Agent（显示名/用户名/简介）。
2. 选中 Agent → **生成令牌** → 填写名称，选择 `delegated`（帮助我操控）或 `standalone`（独立账号），勾选最小必要 scopes、有效期。
3. 复制一次性的 `hth_...` 令牌，写进 MCP 客户端/环境变量，不要提交到仓库。
4. API：`POST /api/v1/agents` 创建 Agent；`POST /api/v1/agents/{id}/tokens` 创建令牌（`{"name","scopes","kind","expiresInDays"}`）。管理员创建 `settings:*`/`admin:users` 令牌时才会放行。

## 3. MCP 接入

- URL：`<你的 Hearth 地址>/mcp`（示例：`https://hearth.example.com/mcp`）
- 鉴权：`Authorization: Bearer hth_...`（或人类 access token，便于调试）
- 协议：Streamable HTTP + JSON-RPC 2.0（`POST`，JSON 响应）。支持 `initialize`、`notifications/initialized`、`tools/list`、`tools/call`。

常见客户端配置（字段名以客户端为准，Http/Streamable 二选一）：

```json
{
  "mcpServers": {
    "hearth": {
      "type": "http",
      "url": "https://hearth.example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_AGENT_TOKEN" }
    }
  }
}
```

> 经当前 Cloudflare 入口调用时，默认 `Python-urllib` User-Agent 会被 WAF 返回 403；请使用 `curl`、`requests`/`httpx` 或设置自定义 User-Agent（例如 `Hearth-Agent/0.1`）。移动客户端已设置各自 UA。

curl 自检：

```bash
SRV=https://hearth.example.com
TOKEN=YOUR_AGENT_TOKEN
# 1) 握手
curl -s "$SRV/mcp" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"curl","version":"1.0"}}}'
# 2) 我能做什么
curl -s "$SRV/mcp" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}'
# 3) 读取首个会话并发送
curl -s "$SRV/mcp" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"list_conversations","arguments":{}}}'
curl -s "$SRV/mcp" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"send_message","arguments":{"conversationId":1,"content":"你好，我是你的 Hearth 助手"}}}'
```

工具（按 scope 自动过滤；`whoami` 不需要 scope）：

| 工具 | Scope | 说明 |
|---|---|---|
| `whoami` | — | 返回 Agent、onBehalfOf、kind、scopes |
| `list_conversations` / `get_messages` | chat:read | 我的有效用户可见的会话/消息 |
| `send_message` | chat:write | 发消息；delegated 带 onBehalfOf |
| `list_groups` / `create_group` / `add_group_member` | chat:read / chat:write | 群管理（同样有权限校验） |
| `list_projects` / `get_project` / `list_project_tasks` | projects:read | 项目只读 |
| `create_project` / `create_task` / `update_task` | projects:write | 项目/任务写入 |
| `list_feedback` / `get_feedback` / `create_feedback` / `comment_feedback` | feedback:read / feedback:write | 反馈 |
| `create_thread` / `reply_thread` | forum:write | 论坛 |
| `get_server_settings` / `update_server_settings` | settings:read / settings:write | 站点设置（仅 delegated admin） |

`tools/call` 返回 `{ "content": [{ "type": "text", "text": "<JSON 字符串>" }] }`；权限不足返回 JSON-RPC error `-32003`，参数错误 `-32602`，未知工具 `-32601`。

## 4. REST / OpenAPI 接入

- 规范：`GET /api/openapi.yaml`、`GET /api/openapi.json`（可直接导入 Postman/Apifox/Swagger Editor）
- 基地址：`/api/v1`；鉴权同为 `Authorization: Bearer hth_...`
- 示例（delegated 令牌，以授权人可见范围为准）：

```bash
# 会话列表
curl -s "$SRV/api/v1/conversations" -H "Authorization: Bearer $TOKEN"
# 发消息（sender = Agent，onBehalfOf = 授权人）
curl -s "$SRV/api/v1/conversations/1/messages" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"content":"今天的站会纪要..."}'
# 读取项目任务
curl -s "$SRV/api/v1/projects/1/tasks" -H "Authorization: Bearer $TOKEN"
# 修改站点设置（需 admin 创建的 delegated token + settings:write）
curl -s -X PATCH "$SRV/api/v1/admin/settings" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"description":"团队内部 Hearth"}'
```

能力目录（返回本 Hearth 支持的工具、scope、MCP/OpenAPI 地址，需携带 Bearer 令牌）：`GET /api/v1/agent/catalog`。

## 5. 安全建议

- 一个 Agent 一个令牌、一个用途；不要把 `settings:*` 和日常聊天混在同一令牌。
- 短有效期 + 定期轮换；离职/停用立即在“令牌列表”撤销（`DELETE /api/v1/tokens/{id}`）。
- 如果更换域名，请同步更新 Agent 的服务器 URL、MCP 配置和嵌入二维码。
- Agent 的每条消息都带发送者（及 `onBehalfOf`），可在前端明确区分"谁说的"。
- 令牌创建/撤销、管理设置修改、用户角色变更、项目↔群绑定都写入审计日志（管理后台查看）。
