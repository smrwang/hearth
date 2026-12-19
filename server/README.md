# Hearth Go 后端

单二进制后端，实现 [`docs/API_CONTRACT.md`](../docs/API_CONTRACT.md) 的全部 REST、WebSocket/WebRTC 信令、MCP、嵌入式连接页、OpenAPI 与附件接口。模块路径为 `hearth/server`，入口为 `cmd/hearth`。

## 快速开始

```bash
export PATH=$HOME/.local/go/bin:$PATH
cd server
go build -o bin/hearth ./cmd/hearth
HEARTH_ADDR=:8080 HEARTH_DB=./hearth.db HEARTH_DATA=./data \
HEARTH_URL=http://localhost:8080 \
HEARTH_ADMIN_USER=admin HEARTH_ADMIN_PASSWORD='admin12345' \
./bin/hearth
```

首次启动自动建表、创建数据目录，并以 `HEARTH_ADMIN_USER` / `HEARTH_ADMIN_PASSWORD` 创建唯一初始管理员（已存在则不改密码）。生产环境必须修改默认密码。按 `Ctrl-C` 或发送 `SIGTERM` 会优雅退出。

辅助文件：

- `internal/hearth/schema.go`：建表与迁移。
- `internal/hearth/server.go`：路由、鉴权、统一错误/JSON 解码、OpenAPI 处理与中间件。
- `cmd/hearth/main.go`：环境变量读取与 HTTP 服务生命周期。
- `scripts/smoke.sh`：在 `localhost:18080`、临时 SQLite 上跑完整烟测，日志写入 `scripts/smoke.log`；结束时自动停服并清理临时目录。
- `scripts/validate_openapi.go`：烟测调用的 OpenAPI YAML/JSON 校验器。
- `internal/hearth/hearth_test.go`：未读/权限与 Agent/MCP/委派作用域单元测试。

## 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `HEARTH_ADDR` | `:8080` | HTTP 监听地址 |
| `HEARTH_DB` | `./hearth.db` | SQLite 数据库路径 |
| `HEARTH_DATA` | `./data` | 附件根目录，文件写入 `data/attachments/` |
| `HEARTH_URL` | 空（按请求推断） | 对外绝对 URL，包含反向代理子路径时也原样保留，如 `https://example.com/hearth`。用于附件 URL、嵌入二维码、iframe snippet、Agent 目录。生产反代必须显式设置。未设置时由 `Host`、TLS/`X-Forwarded-Proto` 推断，不会自动识别代理前缀。 |
| `HEARTH_ADMIN_USER` | `admin` | 初始管理员用户名（仅首次创建） |
| `HEARTH_ADMIN_PASSWORD` | `admin12345` | 初始管理员密码（仅首次创建） |
| `HEARTH_SMTP_HOST` | 空 | SMTP 主机；仅用于首次迁移时初始化后台邮箱设置；之后以后台配置为准 |
| `HEARTH_SMTP_PORT` | `465` | SMTP 端口 |
| `HEARTH_SMTP_USER` / `HEARTH_SMTP_PASSWORD` | 空 | SMTP 账号与授权码（163 使用授权码）；首次迁移导入数据库后不再覆盖后台修改 |
| `HEARTH_SMTP_FROM` | 等于 USER | 发件地址 |
| `HEARTH_SMTP_TLS` | 465→`ssl`，其它→`starttls` | 隐式 TLS 或 STARTTLS |
| `HEARTH_VERSION` | `0.1.0` | 对外展示和 `serverInfo.version` 使用的版本号 |
| `HEARTH_ICE_SERVERS` | 两个公共 STUN | JSON 数组，原样作为 `GET /api/v1/rtc/config` 的 `iceServers` 返回。必须是合法 JSON 数组；非法时进程启动失败。 |

`POST /api/v1/auth/email-code` 与 `POST /api/v1/auth/password/reset` 提供邮箱验证码注册/找回；验证码表由迁移 4 自动创建。迁移 5 增加邮箱注册策略与后台 SMTP 字段；管理员通过人类管理员专用的 `GET/PATCH /api/v1/admin/email-settings` 切换 `emailRequired` 并填写发信邮箱、授权码、SMTP 主机/端口/TLS。授权码只写入数据库且永不出现在接口响应、审计或日志中，不要提交到 Git。`emailEnabled` 表示发信是否就绪；`emailRequired` 才决定注册是否强制验证。

`HEARTH_URL` 变化后旧嵌入二维码中的地址不会自动改写，需要重新生成。SQLite 使用 WAL、`busy_timeout=5000`，并限制单连接以避免 `database is locked`。

## 数据库与迁移

启动时执行 `schema_migrations` 记录的按序迁移：

1. `schemaMigration1`：完整初始 schema（用户、会话、群、消息、反馈、论坛、公告、版本、项目/任务、通知/偏好/推送订阅、Agent/令牌、审计、邀请、注册审核、附件、设置、通话无关的持久数据）。
2. `schemaMigration2`：`ALTER TABLE agent_profiles ADD COLUMN created_at TEXT NOT NULL DEFAULT ''`，修复 Agent 创建时缺列的问题；全新库和已有 v1 库都会执行。

新增迁移只需把 SQL 追加到 `schema.go` 的 `migrations` 切片；不要修改已发布迁移（SQLite 的 `ALTER TABLE ADD COLUMN` 是幂等的迁移步骤，由迁移表保证只执行一次）。数据库文件与 `data/` 是持久资产，升级前备份。

## OpenAPI 与文档地址

- `GET /api/openapi.yaml`：YAML，公开。
- `GET /api/openapi.json`：同一份文档的 JSON 形式，公开。
- 运行时 `servers[0].url` = `HEARTH_URL` 的路径前缀 + `/api/v1`；未设置前缀时为 `/api/v1`，例如外层地址为 `https://host/hearth` 时得到 `/hearth/api/v1`。`info.version` 取 `HEARTH_VERSION`。
- YAML 嵌入于二进制（`assets.go` 的 `//go:embed`），包含 73 条路径与 Bearer 安全方案；`/mcp` 作为单独协议端点说明，不要求在 OpenAPI 的 REST paths 中。
- Agent 目录返回的 `mcpUrl` / `openapiUrl` 是包含 `HEARTH_URL` 的绝对地址（契约示例写相对路径）；前端 `resolveCatalogUrl` 同时接受绝对和相对地址。子路径部署时绝对地址才不会丢前缀。

## 实现约定与契约决策

- **统一错误**：所有 API 错误均为 `{"error":{"code","message"}}`；成功无正文使用 204；创建使用 201；时间为 UTC RFC3339Nano 字符串。
- **认证**：人类 access token `hsa_`、refresh token `hsr_`、Agent token `hth_`；DB 只保存 SHA-256 哈希。access 7 天、refresh 30 天；refresh 轮换并删除旧值。改密吊销全部会话；禁用用户会删除 access/refresh token 并关闭其现有 WebSocket；登出也会关闭对应 WebSocket。
- **Agent**：Agent 账号 `kind="agent"`、`role="user"`；delegated 有效用户为创建者，消息 `sender` 为 Agent、`onBehalfOf` 为创建者；standalone 有效用户为 Agent。scope 对普通 REST 与 MCP 都生效，人类 token 不受 scope 限制。`settings:*` 只有管理员可授予，且 delegated owner 被降级后 settings 权限立即失效；standalone 永远不具备管理员能力。
- **消息**：`clientId` 由 `sender_id` 维度在 5 分钟内幂等返回同一条消息；编辑仅发送者；删除允许发送者、群 owner/admin 或平台管理员，软删除后正文为空并带 `deletedAt`；未读数为 `id > last_read_message_id` 且排除自己（含 delegated 的 onBehalfOf 本人）的未删除消息。
- **@提及/通知**：以 `@username` 匹配群或私聊成员，回复也产生 mention 通知；通知偏好支持 `mentions` / `directMessages` / `groupMessages` / `tasks` / `feedback` / `announcements`；`/notifications` 仅人类 token。推送订阅仅持久化，不实际投递系统推送。
- **项目事件**：任务事件只发给项目成员；绑定群时按 `events`（默认 `task.created`、`task.assigned`、`task.completed`，可选 `task.updated`）以 system 账号向群会话发 `[Hearth]` 前缀文本消息。绑定/解绑要求调用者同时是项目 owner/admin 且是群 owner/admin，并写审计。
- **嵌入**：`hearth://connect?u=<urlencoded>&i=<inviteCode>`；`embedInviteEnabled` 时 `invite=1` 生成或复用当前自动邀请码（TTL 120 秒、一次性，用后下次请求自动轮换）。`embedAllowOrigins` 支持逗号分隔字符串或字符串数组，输出为 `Content-Security-Policy: frame-ancestors ...`，默认 `*`。
- **WebSocket**：`/api/v1/ws?token=` 只接受人类 access token；`hello` 后支持客户端 `ping`→`pong`，服务端每 30 秒发送协议层 ping。消息、已读、群更新、项目任务、反馈更新和通知都会广播。同一用户可有多个连接；只有最后一个连接断开时才以 `disconnect` 结束其活跃通话。
- **WebRTC 信令**：`GET /api/v1/rtc/config` 需 `chat:read`；默认两个公共 STUN，TURN 由 `HEARTH_ICE_SERVERS` 配置。仅 DM、仅 1:1；call 状态保存在内存，45 秒无人接听以 `timeout` 结束；主叫忙回 `call.ended busy`，被叫忙回 `call.rejected busy`；登出/断线/主动结束语义按契约。**只做信令，不中继媒体或录音**。
- **MCP**：`POST /mcp`，JSON-only Streamable HTTP，协议版本 `2025-03-26`；`initialize`、`notifications/initialized`（202）、`tools/list`、`tools/call`。按 scope 过滤工具；缺少 scope 为 JSON-RPC `-32003`（`forbidden: missing scope ...`），未知工具 `-32601`，参数错误 `-32602`。`tools/call` 成功返回 `content[0].text` 为 JSON 字符串。
- **附件**：multipart 字段 `file`，最大 50MB；允许图片/音视频/常见文档，拒绝 SVG/HTML/脚本等可执行内容；随机 64 位 key 存盘，数据库存元数据。`GET /api/v1/files/{key}` 公开、不可枚举，按 MIME 返回 inline/attachment。
- **审计**：用户角色/禁用、设置修改、邀请码、Agent 创建/删除、令牌创建/撤销、注册审批、公告/版本、论坛管理、项目群绑定/解绑等关键动作写入审计；登录按契约不记录。
- **限流**：登录按客户端 IP 的内存令牌桶限流，返回 429；单进程有效，重启和多实例不共享。

## 验证

```bash
export PATH=$HOME/.local/go/bin:$PATH
cd server
go test ./...
go vet ./...
go build -o bin/hearth ./cmd/hearth
./scripts/smoke.sh
```

烟测始终绑定 `localhost:18080`，使用 `mktemp` 临时 SQLite/数据目录，结束时杀掉进程；日志保留在 `scripts/smoke.log`。覆盖：健康检查/OpenAPI YAML+JSON 校验、管理员登录、邀请码、注册/审核/拒绝、群与 owner/admin/非成员权限、消息/提及/未读/已读/非发送者编辑、通知偏好/推送订阅、反馈评论/投票/状态更新/转任务、项目成员/任务/反馈转换、项目与群双向权限绑定及 `[Hearth]` 群事件、Agent 创建/令牌、Agent REST 的 sender/onBehalfOf、MCP initialize/tools/list/tools/call 与 scope 拒绝、嵌入 info/QR/页面/snippet、RTC config、WebSocket hello 与 ping/pong。

## 已知限制（诚实清单）

- 单进程/单机实现：WebSocket 连接表与活跃通话表在内存，重启丢失；不支持水平扩容共享状态。
- WebRTC 仅信令；不内置 STUN/TURN 媒体服务，不提供屏幕共享、群通话、录制或通话记录。
- 推送订阅只作持久化记录，不实现 APNs/FCM/Web Push 实际投递。
- 登录限流为进程内内存桶，不共享。
- 附件不生成缩略图/不转码（契约允许），只做大小、类型与文件名安全检查。
- 当前嵌入式 `static/` 是占位 SPA；完整 Web 前端在仓库 `web/` 中单独构建，若要单二进制带完整前端，构建后把产物放入 `server/static/` 再重新 `go build`。
- OpenAPI 覆盖全部 REST 路由与安全方案，但部分请求/响应 schema 为通用对象（例如部分 POST 复用列表实体 schema），不宣称逐字段建模到生成客户端 SDK 的程度；契约精确字段行为以上述实现和烟测为准。
- 群变更的系统提示消息按契约“可选”未强制生成；核心 `group.updated` 广播已实现。
- 当前版本已实现 SMTP 验证码注册与找回密码；未实现投递回执、退信处理和大批量发送队列。
- 迁移 5 首次启动会把环境变量 SMTP 导入数据库；此后后台数据库配置为准。备份数据库时请按敏感文件管理。

## 最小演示

```bash
# 登录（初始管理员）
curl -s http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"login":"admin","password":"admin12345"}'

# OpenAPI
curl -s http://localhost:8080/api/openapi.yaml | head

# MCP initialize（token 从 Agent 令牌接口获取）
curl -s http://localhost:8080/mcp \
  -H 'Authorization: Bearer hth_...' -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'
```
