# Hearth API Contract v1

> 所有实现（Go 后端、Web、鸿蒙、安卓、桌面、MCP）以本文件为准。字段名不一致时以本文件为准并修正实现。
> 基础路径 `/api/v1`；JSON UTF-8；所有 ID 为整数（int64）；时间为 RFC3339 字符串。
> 认证：`Authorization: Bearer <token>`。人类会话 token 前缀 `hsa_`（access）/`hsr_`（refresh）；Agent token 前缀 `hth_`。
> 错误体：`{"error":{"code":"...","message":"..."}}`；HTTP 状态：400 参数、401 未登录、403 无权限、404 不存在、409 冲突、429 限流。
> 成功但无正文：204。创建成功：201。列表接口尽可能返回对象（见各接口）。

## 0. 共享类型

```jsonc
User { id, username, displayName, avatar, kind: "user"|"agent"|"system", role: "admin"|"user"|"guest",
       status: "active"|"disabled", email?, bio?, createdAt }
Instance { name, description, logo, url, version, registration: "open"|"invite"|"approval"|"closed",
           inviteRequired, embedInviteEnabled, minClientVersion, features: string[], announcement?,
           emailEnabled?, emailRequired? }
InstancePublic := Instance (除 embedInviteEnabled，可保留)
Attachment { id, key, name, mime, size, url, width?, height? }
Message { id, conversationId, sender: User, content, contentType: "text"|"markdown",
          replyToId?, replyPreview?, attachments: Attachment[], onBehalfOf?: User,
          createdAt, editedAt?, deletedAt? }   // 删除后 content 为 "" 且带 deletedAt
Conversation { id, kind: "dm"|"group", title, avatar?, groupId?, lastMessage?: Message,
               lastReadMessageId, unread, memberCount?, muted? }
ConversationDetail { conversation: Conversation, participants: User[], group?: Group }
Group { id, name, ownerId, announcement, memberCount, role: "owner"|"admin"|"member",
        conversationId, createdAt }
GroupDetail { group: Group, members: [{ user: User, role: string }] }  // role: owner|admin|member
Feedback { id, type: "bug"|"suggestion"|"question", title, body,
           status: "open"|"accepted"|"in_progress"|"resolved"|"closed"|"rejected",
           votes, voted, reporter: User, attachments: Attachment[], taskId?, createdAt, updatedAt }
FeedbackComment { id, author: User, body, createdAt }
FeedbackDetail { feedback: Feedback, comments: FeedbackComment[] }
ForumThread { id, title, category: "general"|"help"|"showcase", author: User, pinned, locked,
              replies, lastReplyAt?, createdAt, snippet }
ForumPost { id, author: User, body, createdAt }
ThreadDetail { thread: ForumThread, posts: ForumPost[] }
Announcement { id, title, body, author: User, pinned, createdAt }
ReleaseAsset { platform: "web"|"windows"|"linux"|"android"|"harmonyos"|"server"|"source",
               url, size?, sha256? }
Release { id, version, notes, assets: ReleaseAsset[], createdBy: User, createdAt }
Project { id, key, name, description, ownerId, role: "owner"|"admin"|"member"|null,
          memberCount, openTasks, doneTasks, createdAt }
ProjectMember { user: User, role: "owner"|"admin"|"member" }
ProjectGroupLink { groupId, groupName, isPrimary, events: string[] }
ProjectDetail { project: Project, members: ProjectMember[], statuses: string[],
                groupLinks: ProjectGroupLink[], myRole }
Task { id, projectId, key, title, description, type: "task"|"feature"|"bug"|"test",
       status, priority: "low"|"medium"|"high"|"urgent", assignee?: User, dueDate?,
       createdBy: User, createdAt, updatedAt, feedbackId? }
Notification { id, type, title, body, actor?: User, link?, read, createdAt }
AuditEntry { id, actor?: User, action, target, detail, createdAt }
TokenInfo { id, name, agentId, agentName, scopes: string[], kind: "standalone"|"delegated",
            lastUsedAt?, expiresAt?, createdAt }
AdminStats { users, agents, groups, projects, feedback, messages, online }
NotificationPrefs { mentions, directMessages, groupMessages, tasks, feedback, announcements }
OnboardingState { completed: boolean, completedAt?: string }
```

默认项目工作流状态：`["todo","in_progress","review","done"]`，可在项目创建/更新时传 `statuses` 覆盖。
默认项目事件订阅：`["task.created","task.assigned","task.completed"]`，可选 `task.updated`。

## 1. 公开 / 实例

- `GET /api/v1/instance` → `InstancePublic`（公开，CORS `*`，无需登录）。
- `GET /api/v1/healthz` → `{ "status":"ok" }`。
- `GET /embed/connect?theme=auto|light|dark&lang=zh|en&invite=1` → HTML 嵌页（非 /api 路径；iframe 可嵌入；`frame-ancestors` 由 `embedAllowOrigins` 决定，默认 `*`）。
- `GET /api/v1/embed/info?invite=1|0` → `{ instance, connectUrl: "hearth://connect?u=<urlencoded>", inviteCode?, inviteExpiresAt? }`（公开；`invite=1` 且服务器开启 `embedInviteEnabled` 时生成/复用当前轮换邀请码，TTL 120s，一次性）。
- `GET /api/v1/embed/qr.png?invite=0|1&v=<ts>` → 二维码 PNG（内容：`hearth://connect?u=<urlencoded baseUrl>[&i=<inviteCode>]`）。`invite=1` 时同上。公开。
- 管理：`GET /api/v1/admin/embed/snippet` → `{ url: "<server>/embed/connect", snippet: "<iframe ...></iframe>" }`（admin）。

## 2. 认证与账号

- `POST /api/v1/auth/email-code` 体 `{ email, purpose: "register"|"reset" }` → 200 `{ sent: true, expiresInSeconds, resendAfterSeconds }`（公开）。
  - `register`：检查注册开关、邮箱占用和待审核申请；验证码 10 分钟有效、60 秒冷却、每邮箱每小时最多 5 次；发送失败 503 `email_send_failed`。
  - `reset`：始终返回 200（不泄露账号是否存在）；存在的启用账号会收到重置验证码。
  - 未配置 SMTP 时返回 503 `email_unavailable`。公开接口，独立按 IP 限流。
- `POST /api/v1/auth/register` 体 `{ username, email?, emailCode?, password, displayName, inviteCode? }`
  - 管理员在邮箱设置中开启 `emailRequired` 且发信就绪（`GET /api/v1/instance` 同时返回 `emailRequired=true`、`emailEnabled=true`）时，`email` 必填且必须带同邮箱、`purpose=register` 的 6 位验证码，否则 400 `email_required` / `email_code_required` / `email_code_invalid`；策略开启但发信不可用时注册返回 503 `email_unavailable`。
  - `emailRequired=false` 时邮箱可选且不要求验证码（发信仍可用于找回密码）；`emailEnabled=false` 表示当前没有可用的 SMTP。
  - open → 201 `{ accessToken, refreshToken, user }`
  - invite → 需要有效 inviteCode（403 `invite_required` / `invite_invalid`）
  - approval → 202 `{ pending: true, message: "..." }`（写入审核队列）
  - closed → 403 `registration_closed`
  - 用户名规则 `^[a-z0-9_.-]{3,32}$`（小写存储）；密码至少 8 位。
- `POST /api/v1/auth/password/reset` 体 `{ email, code, password }` → 204（公开；验证码一次性且成功后该账号全部会话失效；错误验证码、过期或未知邮箱统一为 400 `email_code_invalid`）。
- `POST /api/v1/auth/login` 体 `{ login, password }`（login 可用 username 或 email）→ 200 `{ accessToken, refreshToken, user }`；禁用用户 403。
- `POST /api/v1/auth/refresh` 体 `{ refreshToken }` → 200 `{ accessToken, refreshToken }`（旧 refresh 轮换失效）。
- `POST /api/v1/auth/logout` 体 `{ refreshToken? }`（或 Bearer 即可）→ 204。
- `GET /api/v1/auth/me` → `User`。
- `PATCH /api/v1/auth/me` 体 `{ displayName?, bio?, avatar? }` → `User`。
- `POST /api/v1/auth/change-password` 体 `{ oldPassword, newPassword }` → 204。
- `GET /api/v1/me/onboarding` → `{ completed, completedAt? }`（人类账号）。新账号初始为 `completed:false`；Web 端首次登录后进入新手向导。
- `PATCH /api/v1/me/onboarding` 体 `{ completed: boolean }` → 同上。`true` 记录当前完成时间，`false` 重置为未完成；状态按账号持久化，跨设备生效。

## 3. 管理后台

- `GET /api/v1/admin/settings` → `Instance` 全量（含 `embedAllowOrigins`、`embedInviteEnabled`、`registration`、`inviteRequired`、`emailEnabled`、`emailRequired`）；不包含 SMTP 凭据。MCP/delegated token 的 `update_server_settings` 仍只修改普通站点字段。
- `PATCH /api/v1/admin/settings` 体 `{ name?, description?, logo?, registration?, inviteRequired?, embedInviteEnabled?, embedAllowOrigins? }` → `Instance`。邮箱开关与 SMTP 不在此接口修改。
- `GET /api/v1/admin/email-settings`（仅人类管理员）→ `{ emailRequired, ready, smtp: { host, port, tls, user, from, passwordSet } }`；`smtp.password` 永不返回，响应带 `Cache-Control: no-store`。
- `PATCH /api/v1/admin/email-settings`（仅人类管理员）体 `{ emailRequired?, smtp?: { host?, port?, tls?, user?, from?, password? } }` → 同上。`smtp.password` 只写；省略或空字符串保持原授权码。开启 `emailRequired=true` 前必须有可用的发信配置，否则 400 `email_not_configured`。`tls` 为 `ssl` / `starttls`；主机留空时由邮箱域名推导（如 `@163.com` → `smtp.163.com`）。环境变量 SMTP 在首次迁移时导入数据库，之后后台数据库配置为准。
- `GET /api/v1/admin/stats` → `AdminStats`。
- `GET /api/v1/admin/audit?limit=100&offset=0` → `{ items: AuditEntry[], total }`；记录登录以外的关键管理操作（用户改角色/禁用、设置修改、邀请码、Agent/令牌创建撤销、项目群绑定/解绑等）。
- `GET /api/v1/admin/invites` → `{ items: [{ id, code, maxUses, usedCount, expiresAt?, createdAt, active }] }`。
- `POST /api/v1/admin/invites` 体 `{ maxUses?, expiresInHours? }`（默认 1 次、72 小时）→ 201 `{ id, code, ... }`。
- `DELETE /api/v1/admin/invites/{id}` → 204。
- `GET /api/v1/users?q=` → `{ items: User[] }`（任意登录用户；用于加群/加项目成员；排除 system，可按 q 匹配 username/displayName）。
- `GET /api/v1/admin/users?q=&limit=100&offset=0` → `{ items: User[], total }`。
- `PATCH /api/v1/admin/users/{id}` 体 `{ role?, status?, displayName?, email? }` → `User`。不可禁用/降级自己；至少保留一个 admin。
- `GET /api/v1/admin/registration-requests` → `{ items: [{ id, username, email, displayName, status, createdAt }] }`。
- `POST /api/v1/admin/registration-requests/{id}/approve` 体 `{ role?: "user"|"admin" }` → 201 `{ user }`。
- `POST /api/v1/admin/registration-requests/{id}/reject` → 204。
- `POST /api/v1/admin/announcements` 体 `{ title, body, pinned? }` → 201 `Announcement`；`DELETE /api/v1/admin/announcements/{id}` → 204。
- `POST /api/v1/admin/releases` 体 `{ version, notes, assets: ReleaseAsset[] }` → 201 `Release`；`DELETE /api/v1/admin/releases/{id}` → 204。
- `PATCH /api/v1/admin/forum/threads/{id}` 体 `{ pinned?, locked? }` → `ForumThread`。

## 4. 会话与消息

- `GET /api/v1/conversations` → `{ items: Conversation[] }`（我参与的；按最后消息时间倒序；DM 的 title 为对方 displayName、avatar 为对方头像；group 为群名；含 unread=未读数、lastReadMessageId）。
- `GET /api/v1/conversations/{id}` → `ConversationDetail`（必须是我参与的会话）。
- `POST /api/v1/conversations/dm` 体 `{ userId }` → 200 `Conversation`（存在则返回已有）。
- `GET /api/v1/conversations/{id}/messages?beforeId=&afterId=&limit=50` → `{ items: Message[] }`（**按 id 升序**；beforeId 取更早、afterId 取更新；limit 默认 50 最大 200；软删除消息以 deletedAt 形式返回）。
- `POST /api/v1/conversations/{id}/messages` 体 `{ content, contentType?: "text"|"markdown", replyToId?, attachmentIds?: number[], clientId? }` → 201 `Message`。
  - 幂等：同一 sender 的 `clientId` 5 分钟内重复提交返回同一消息。
  - 空内容且无附件 → 400。content 最大 20000 字符。
  - 成员校验：群会话必须群成员；DM 必须参与者。被禁言/禁用拒绝。
  - 触发：未读、通知（@ / 私信）、WS 广播、Agent `onBehalfOf`。
- `PATCH /api/v1/messages/{id}` 体 `{ content }` → `Message`（仅发送者本人；更新 editedAt；写审计? 否）。
- `DELETE /api/v1/messages/{id}` → 204（发送者本人，或群主/群管理员，或平台管理员；软删除；WS 广播）。
- `POST /api/v1/conversations/{id}/read` 体 `{ messageId }` → 200 `{ lastReadMessageId }`（只能前进；WS 广播 conversation.read）。

## 5. 群管理

- `GET /api/v1/groups` → `{ items: Group[] }`（我加入的群）。
- `POST /api/v1/groups` 体 `{ name }` → 201 `Group`（自动建群会话；创建者为 owner）。
- `GET /api/v1/groups/{id}` → `GroupDetail`（成员可见）。
- `PATCH /api/v1/groups/{id}` 体 `{ name?, announcement? }` → `Group`（owner/admin）。
- `DELETE /api/v1/groups/{id}` → 204（仅 owner）。
- `POST /api/v1/groups/{id}/members` 体 `{ userId }` → 204（owner/admin；或群设置允许？v1 仅 owner/admin）。新成员自动进入群会话；已存在返回 204。
- `DELETE /api/v1/groups/{id}/members/{userId}` → 204（owner/admin 可移除他人；本人可退出；owner 不可退出）。
- `PATCH /api/v1/groups/{id}/members/{userId}` 体 `{ role: "admin"|"member"|"owner" }` → 204。
  - 仅 owner 可任命/撤销管理员、转让群主（owner → member）；owner 自己不能被降级；不能转让给非成员。
- 群变更后向群成员广播 `group.updated` 与系统提示消息（可选）。

## 6. 附件

- `POST /api/v1/attachments`（multipart/form-data，字段 `file`）→ 201 `Attachment`。最大 50MB；允许图片/视频/音频/常见文档；图片生成缩略图可省（v1 可选不压缩）。
- `GET /api/v1/files/{key}` → 二进制（公开，无需鉴权；`Content-Type` 按 MIME；图片/视频 inline，其余 attachment；带 `Content-Disposition` 文件名）。`key` 为 32+ 位随机串，不可枚举。
- 头像直接使用已上传附件 `url`，或留空（前端显示首字母）。

## 7. 反馈

- `GET /api/v1/feedback?status=&type=&mine=1&limit=50&offset=0` → `{ items: Feedback[], total }`（全部登录用户可见）。
- `POST /api/v1/feedback` 体 `{ type, title, body, attachmentIds?: number[] }` → 201 `Feedback`（reporter=当前用户）。
- `GET /api/v1/feedback/{id}` → `FeedbackDetail`。
- `POST /api/v1/feedback/{id}/comments` 体 `{ body }` → 201 `FeedbackComment`。
- `PATCH /api/v1/feedback/{id}` 体 `{ status? }` → `Feedback`（admin；或该反馈关联任务所在项目的 owner/admin）。
- `POST /api/v1/feedback/{id}/vote` → 200 `{ votes, voted }`（切换投票）。
- `POST /api/v1/feedback/{id}/convert` 体 `{ projectId, title? }` → 201 `{ feedback: Feedback, task: Task }`（项目成员/负责人或 admin；创建任务并把 feedback.taskId 写入；反馈状态变 accepted；写通知给 reporter）。
  - 任务默认 type=bug、status=todo、priority=medium；任务标题默认 `[反馈] `+原标题。

## 8. 论坛

- `GET /api/v1/forum/threads?category=&limit=50&offset=0` → `{ items: ForumThread[], total }`（按 pinned desc, lastReplyAt desc）。
- `POST /api/v1/forum/threads` 体 `{ title, body, category? }` → 201 `ForumThread`（同时生成首帖）。
- `GET /api/v1/forum/threads/{id}` → `ThreadDetail`。
- `POST /api/v1/forum/threads/{id}/posts` 体 `{ body }` → 201 `ForumPost`（锁帖 403）。

## 9. 公告与版本

- `GET /api/v1/announcements?limit=50` → `{ items: Announcement[] }`。
- `GET /api/v1/releases?limit=50` → `{ items: Release[] }`。

## 10. 项目与任务

- `GET /api/v1/projects` → `{ items: Project[] }`（我参与的项目；不返回未加入的）。
- `POST /api/v1/projects` 体 `{ key?, name, description?, statuses? }` → 201 `Project`（key 若缺省由 name 生成，如 `PRJ`/首字母；保证唯一）。
- `GET /api/v1/projects/{id}` → `ProjectDetail`（成员仅；admin 可看所有）。
- `PATCH /api/v1/projects/{id}` 体 `{ name?, description?, statuses? }` → `Project`（owner/admin）。
- `DELETE /api/v1/projects/{id}` → 204（owner）。
- `POST /api/v1/projects/{id}/members` 体 `{ userId, role?: "member"|"admin"|"owner" }` → 204（owner/admin；只能转让 owner 给成员? 允许 owner 指定 owner → 原 owner 变 admin）。
- `DELETE /api/v1/projects/{id}/members/{userId}` → 204（owner/admin；不可移除最后一个 owner）。
- `GET /api/v1/projects/{id}/tasks` → `{ items: Task[] }`（成员）。
- `POST /api/v1/projects/{id}/tasks` 体 `{ title, description?, type?, status?, priority?, assigneeId?, dueDate? }` → 201 `Task`（成员；key = `KEY-<递增号>`）。
- `PATCH /api/v1/tasks/{id}` 体 `{ title?, description?, status?, priority?, assigneeId?, dueDate? }` → `Task`（成员）。
- `DELETE /api/v1/tasks/{id}` → 204（成员）。
- `POST /api/v1/projects/{id}/groups` 体 `{ groupId, isPrimary?, events?: string[] }` → 204。
  - 需要调用者同时是该项目 owner/admin，且是该群 owner/admin；否则 403。若 isPrimary=true，解除该项目其它主群标记。
  - 绑定后项目任务事件会以系统账号身份向群会话发消息（`contentType: "text"`，前缀 `[Hearth]`）。
- `DELETE /api/v1/projects/{id}/groups/{groupId}` → 204（同上权限）。

## 11. 通知与偏好

- `GET /api/v1/notifications?unread=1&limit=30&offset=0` → `{ items: Notification[], total }`。
- `GET /api/v1/notifications/unread-count` → `{ count }`。
- `POST /api/v1/notifications/read` 体 `{ ids?: number[], all?: boolean }` → 204。
- `GET /api/v1/me/preferences` → `NotificationPrefs`。
- `PATCH /api/v1/me/preferences` 体 `Partial<NotificationPrefs>` → `NotificationPrefs`。
- `POST /api/v1/push/subscriptions` 体 `{ platform: "harmony"|"android"|"web"|"desktop", token }` → 204；`DELETE /api/v1/push/subscriptions?platform=&token=` → 204。
- 通知触发（最小集）：mention（消息内容含 `@username` 或回复了我的消息）、dm（私信，可被偏好关闭）、task_assigned、feedback_status。通知含 link 字段（Web 路由，如 `/chat?c=12`、`/projects/3?task=9`、`/feedback/5`）。

## 12. Agent 接入

### 12.1 账号与令牌

- `GET /api/v1/agents` → `{ items: AgentAccount[] }`；AgentAccount = User + `{ description, ownerId, tokenCount }`。普通用户只看自己拥有的；admin 看全部。
- `POST /api/v1/agents` 体 `{ displayName, username?, description? }` → 201 `AgentAccount`。创建者=owner；agent 账号 kind="agent"、role="user"；username 缺省由 displayName 生成（冲突加后缀）。
- `PATCH /api/v1/agents/{id}` 体 `{ displayName?, description?, avatar? }` → `AgentAccount`（owner 或 admin）。
- `DELETE /api/v1/agents/{id}` → 204（owner 或 admin；禁用账号并撤销其令牌）。
- `POST /api/v1/agents/{id}/tokens` 体 `{ name, scopes: string[], kind?: "standalone"|"delegated", expiresInDays?: number }` → 201 `{ token: "hth_<secret>", info: TokenInfo }`。
  - 仅 agent 的 owner 或 admin 可创建；`kind` 缺省 "delegated"（delegated 表示代表创建者操作，当前只有创建者本人能代表；admin 创建的 delegated 代表该 admin）。
  - `scopes` 必须在下列集合内；含 `settings:*` 或 `admin:users` 的令牌只有 admin 可创建。
  - 返回的 `token` 只出现这一次，DB 存哈希。`expiresInDays` 缺省 30（0=永不过期）。
- `GET /api/v1/tokens` → `{ items: TokenInfo[] }`（当前用户创建的全部令牌，含各 agent 的）。
- `DELETE /api/v1/tokens/{id}` → 204（创建者或 admin）。

**Scopes**

```
chat:read, chat:write
users:read
feedback:read, feedback:write
forum:write
projects:read, projects:write
settings:read, settings:write     # 仅 admin 可授予；调用时需要 delegated admin
admin:users                       # 仅 admin 可授予（v1 保留）
```

- 令牌权限 = scope 限制 ∩ 授权人当前权限（delegated：授权人是创建者，若其不再是 admin，settings 权限失效）；standalone：scope 内按 agent 账号自身（user 角色）权限。
- 通过 Agent 令牌调用普通 REST 接口时：`GET /conversations` 等按「有效用户」（delegated=创建者、standalone=agent）的可见性返回；发消息时 `sender`=agent，`onBehalfOf`=创建者（仅 delegated）。
- 审计：令牌创建/撤销记录审计。

### 12.2 能力目录

- `GET /api/v1/agent/catalog`（任意登录或 Agent 令牌）→ `{ name:"Hearth", version, scopes: [{scope, description}], mcpUrl: "/mcp", openapiUrl: "/api/openapi.yaml", tools: [{name, scope, description}] }`。

### 12.3 MCP（Streamable HTTP, JSON only）

- `POST /mcp`；`Authorization: Bearer hth_...`（也接受人类 access token，用于测试）。JSON-RPC 2.0。
- 方法：`initialize`、`notifications/initialized`（返回 202 或 `{}`）、`tools/list`、`tools/call`。
  - initialize 结果：`{ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "hearth", version } }`。
  - tools/list：`{ tools: [{ name, description, inputSchema }] }`（按令牌 scope 过滤）。
  - tools/call：参数 `{ name, arguments }`；结果 `{ content: [{ type: "text", text: JSON 字符串 }], isError?: boolean }`。
- 工具（括号内为所需 scope）：
  - `whoami` — 返回 { agent, onBehalfOf?, scopes, kind }。
  - `list_conversations` (chat:read)、`get_messages` {conversationId, limit?, beforeId?} (chat:read)
  - `send_message` {conversationId, content, replyToId?} (chat:write) — delegated 时带 onBehalfOf；需要有效用户是会话成员。
  - `list_groups` (chat:read)、`create_group` {name} (chat:write)、`add_group_member` {groupId, userId} (chat:write)
  - `list_projects` (projects:read)、`get_project` {projectId} (projects:read)、`list_project_tasks` {projectId} (projects:read)
  - `create_project` {name, key?, description?} (projects:write)、`create_task` {projectId, title, description?, type?, priority?, assigneeId?, dueDate?} (projects:write)、`update_task` {taskId, ...} (projects:write)
  - `list_feedback` {status?, type?, limit?} (feedback:read)、`get_feedback` {feedbackId} (feedback:read)、`create_feedback` {type, title, body} (feedback:write)、`comment_feedback` {feedbackId, body} (feedback:write)
  - `create_thread` {title, body, category?} (forum:write)、`reply_thread` {threadId, body} (forum:write)
  - `get_server_settings` (settings:read)、`update_server_settings` {name?, description?, logo?, registration?, inviteRequired?, embedInviteEnabled?, embedAllowOrigins?} (settings:write，仅 delegated admin)
- `tools/call` 中权限不足返回 JSON-RPC error `{"code": -32003, "message": "forbidden: missing scope ..."}`；参数错误 -32602；未知工具 -32601。

### 12.4 OpenAPI

- `GET /api/openapi.yaml` 与 `GET /api/openapi.json`（公开；`servers: [{url: "/api/v1"}]`；包含上面所有 REST 接口与 Bearer 安全方案）。`/mcp` 单独在文档里说明（不要求写在 OpenAPI 里）。

## 13. WebSocket

- `GET /api/v1/ws?token=<accessToken>`（human token；升级为 WebSocket）。
- 服务端→客户端 JSON：`{ "type": "...", "data": ... }`：
  - `hello` `{ user: User }`
  - `message.created` `Message`
  - `message.updated` `Message`
  - `message.deleted` `{ id, conversationId }`
  - `conversation.read` `{ conversationId, userId, messageId }`
  - `conversation.created` `Conversation`（新会话/被拉入群）
  - `group.updated` `{ groupId }`
  - `task.created` / `task.updated` / `task.deleted`（data = Task 或 `{id, projectId}`；只发给项目成员）
  - `feedback.updated` `Feedback`
  - `notification.created` `Notification`
  - `task` 等广播失败不应影响 REST 结果。
- 客户端→服务端：`{ "type": "ping" }` → `{ "type":"pong" }`；忽略未知类型。服务端每 30s WS ping。
- 连接关闭时客户端应指数退避重连（1s,2s,4s…最大 30s）并刷新 token。

## 14. 系统通知调用（客户端外壳）

- Web 应用在收到 WS 的 `notification.created` 与自身可见性为 hidden 时调用 `window.hearthShell.notify(title, body, link?)`（若存在）或浏览器 `Notification` API。
- Android 外壳需要暴露 JS 接口对象名 `HearthShell` 方法 `notify(title, body, link)`；鸿蒙外壳暴露 `hearthShell.notify`；桌面外壳可选。链接为 Web 路由，点击通知应聚焦并跳转。
- 外壳提供 `window.hearthShell.switchServer()`（可选）：Web 设置页显示“切换服务器”按钮，调用它回到连接页。
- 外壳存储：Android SharedPreferences / 鸿蒙 preferences / 桌面配置文件 保存 `serverUrl`。

## 15. 音视频通话（WebRTC，1:1）—— 补充契约，必须实现

- `GET /api/v1/rtc/config`（需登录；chat:read 范围的 agent 令牌也可读）→ `{ iceServers: [{ urls: ["stun:..."], username?, credential? }], ttlSeconds? }`。ICE 列表来自 env `HEARTH_ICE_SERVERS`（JSON 数组，原样返回）；默认 `[{"urls":["stun:stun.l.google.com:19302"]},{"urls":["stun:stun.cloudflare.com:3478"]}]`。生产 TURN（coturn，TLS 443 + TCP/UDP）由部署者配置并写入该 env。
- 信令通过既有 WS（第 13 节）。仅支持 1:1 私聊会话；媒体 `"audio"|"video"`。客户端生成随机 `callId`（如 uuid）。
- 客户端→服务端 WS 消息：
  - `{type:"call.invite", data:{callId, toUserId, conversationId, media}}`（caller；至多一个活跃通话）
  - `{type:"call.accept", data:{callId}}`
  - `{type:"call.reject", data:{callId, reason?}}`
  - `{type:"call.end", data:{callId}}`
  - `{type:"call.signal", data:{callId, signal}}`，signal 为 `{type:"offer",sdp}` / `{type:"answer",sdp}` / `{type:"candidate",candidate}`，服务端只校验并转发。
- 服务端→客户端 WS 消息：
  - `{type:"call.incoming", data:{callId, fromUser:User, conversationId, media}}`
  - `{type:"call.accepted", data:{callId}}`
  - `{type:"call.rejected", data:{callId, reason?}}`
  - `{type:"call.signal", data:{callId, fromUserId, signal}}`
  - `{type:"call.ended", data:{callId, reason}}`（reason: "hangup"|"rejected"|"busy"|"timeout"|"disconnect"）
- 规则：
  - 服务端校验 conversation 是 DM 且双方为其参与者、`toUserId` 是对方；否则忽略/发送 `call.rejected {reason:"error"}`。
  - 被叫已有活跃通话 → 向主叫发送 `call.rejected {callId, reason:"busy"}`（若有需要向被叫发 `call.incoming` 前先判定）。
  - 主叫已有活跃通话 → 直接给主叫发送 `call.ended {callId, reason:"busy"}`。
  - 45 秒未被接 → 双方 `call.ended {callId, reason:"timeout"}`；任一方 WS 断开、登出、主动 end → 另一方 `call.ended {callId, reason:"disconnect"|"hangup"}`；被叫 reject（可带 reason busy）→ 主叫 `call.rejected`，通话结束。
  - 活跃 call 表保存在内存（callId → callerId, calleeId, conversationId, media, state, createdAt）；不参与媒体转发、不录音。
  - `call.signal` 只转发给该 call 的另一方；仅 call 参与者可发；接受前允许 offer/candidate 到达（可暂存或转发由客户端处理）。
- Web 端必须实现：在 DM 会话头部提供“语音通话/视频通话”按钮；`navigator.mediaDevices.getUserMedia` + `RTCPeerConnection`；offer/answer/ICE 全走上述 WS；来电弹窗（接听/拒绝）；静音、关摄像头、挂断、计时；权限/设备错误的中文提示；通话界面在手机宽度可用。若 `navigator.mediaDevices` 不存在给出提示。无需 TURN 时用默认 STUN；部署文档说明如何配置 coturn。
- 注意：第 13 节“客户端→服务端仅有 ping”的表述由本节扩展；后端 WS 读循环需要处理上述 call.* 消息。
