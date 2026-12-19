# Hearth · 产品设计文档 v0.2

> 状态：待评审草案　｜　日期：2026-12-18　｜　替代：v0.1《星枢协作》
>
> 产品英文名 **Hearth**（不带 LegacyProject 项目名）；配图见 [Hearth-功能思维导图-v0.2.png](Hearth-功能思维导图-v0.2.png)，标志见 [logo/hearth-logo-primary.png](logo/hearth-logo-primary.png)。
>
> 本版按你上一轮的意见重写：英文名、空壳客户端 + 扫码连后端、Web→鸿蒙→安卓→桌面、音视频兼容、系统通知（鸿蒙单独处理）、可嵌入的实时二维码 HTML、沿用 111 服务器并优化、管理员/用户/群主角色、项目挂群聊、以及按官网核对鸿蒙新特性与旧 SDK 的限制。

---

## 0. v0.2 变更摘要（对应上一轮意见）

| 你的意见 | 本版怎么落地 |
|---|---|
| 英文名，别带项目名 | 定名 **Hearth**（“炉边/家园”），标志为“聊天气泡 + 炉火”；全仓库、发布物统一用 Hearth，不出现 LegacyProject |
| 下载的是空壳，注册必须扫部署方后端二维码；开源，别人也能部署 | 第 5 章：客户端**不内置任何服务器**；扫码 / 手动输入地址连后端；多服务器档案；注册由后端决定（开放 / 邀请 / 审核 / 关闭）；服务端自托管（单二进制 + Docker） |
| 按第 3 个顺序 | 第 11 章：**Web → 鸿蒙 → 安卓 → Windows/Linux** |
| 兼容性要好一点（音视频） | 第 9.4 节：标准 WebRTC、一套共享通话模块（Web / Tauri / 鸿蒙 ArkWeb / 安卓 WebView）、TURN over TLS 443 + TCP 回退、Opus/H.264，先 1:1 后群呼 |
| 通知直接让软件调系统；鸿蒙通知逻辑不同，后端留意 | 第 7 章：统一通知服务 + 平台适配层。鸿蒙分两层：进程存活用 Notification Kit 本地通知；进程被杀后必须 Push Kit，涉及 AGC、签名、自分类权益；给出推送中继方案 |
| 网页可粘贴一段 HTML 显示实时二维码 | 第 5.3 节：`/embed/connect` 页 + 复制 iframe 代码；二维码按服务器地址/邀请码变化实时重绘 |
| 服务器先用这一台，看优化方向 | 第 10 章：Go 单二进制 + SQLite 默认（约 150–300 MB）；systemd 限额、静态缓存、备份、磁盘配额；音视频默认关闭 |
| Logo 我自己看着办 | 已出：`logo/` 下有 icon SVG/PNG 与横版主标 |
| 即时通讯必须有管理员、用户、群主；项目能挂到群聊 | 第 3 章角色权限表；第 6.3 节“项目 ↔ 群”；思维导图单列 |
| 本机鸿蒙 SDK 有点老，看官网新特性 | 第 8.2 节：本机 **5.1.0(18)**；官网当前 **26.0.0（推荐）/26.0.1（尝鲜）**；沉浸光感等为 API 26 才有的能力；给兼容降级方案 |

---

## 1. 命名与标志

- **名称：Hearth**（读音 /hɑːrθ/，意为炉边、家里生火的地方）。不带 LegacyProject，也不含“星”字，方便全球开源。
- 定位副标题：**Chat · Community · Projects**。产品内多语言：中文界面可称“Hearth 协作”，但不另起中文名。
- 标志（已产出）：
  - 图标：橙红渐变圆角方形，白色聊天气泡里一簇炉火（聊天 + 社区/家园）；小尺寸仍可辨认。
  - 主标：图标 + `Hearth` 字标 + 副标题 `Chat · Community · Projects`。
  - 文件：`logo/hearth-icon.svg`、`logo/hearth-icon-1024.png`、`logo/hearth-logo-primary.svg`、`logo/hearth-logo-primary.png`。
- 命名是否最终采用见第 13 章；若改名，只需全局替换品牌 token（代码里统一走 `brand/` 与 `BRAND_NAME`）。

---

## 2. 定位、目标与非目标

**一句话**：Hearth 是一个开源的“社区 + 即时通讯 + 研发协作”平台。任何人都能部署自己的后端；客户端是通用空壳，扫谁的二维码就连谁的服务器。

**目标（v1）**

1. **即时通讯**：单聊 / 群聊 / 频道 / 话题；文本、Markdown、图片、语音、视频、文件、位置；引用、转发、撤回、编辑、置顶、收藏；已读、未读、@、搜索、多端同步、离线补拉、断线重连；群主 / 群管理员 / 成员完整群管理；好友与黑名单。
2. **连接**：空壳客户端扫码连接任意 Hearth 后端；注册方式由后端配置；可嵌入网页的实时二维码。
3. **社区与反馈**：反馈提交（可附带设备 / 版本 / 日志）→ 状态流转 → 评论、投票、合并 → 一键转任务 → 状态回写；论坛；公告 / 更新日志；下载中心。
4. **研发协作**：项目、成员与角色、需求 / 任务 / 缺陷、看板 / 列表 / 甘特 / 日历、迭代、里程碑、版本发布、工作流、评审验收、文档、仓库集成、统计；**项目 ↔ 群聊绑定**。
5. **五端**：Web、HarmonyOS NEXT、Android、Windows、Linux。
6. **通知**：用各端系统通知；后端做统一通知服务与适配。

**非目标（v1）**

- 红包 / 转账 / 支付、动态流、短视频、直播、游戏。
- 端到端加密（M3 评估）、跨实例联邦（M3）。
- 自建 CI（只接仓库事件）；自建邮件服务器（SMTP 可选）。
- iOS（未列入本轮范围）。

**原则**：自托管优先、单机可跑、数据归部署者、API 优先、兼容性优先于炫技。

---

## 3. 用户与角色（必做）

### 3.1 角色清单

| 层级 | 角色 | 说明 |
|---|---|---|
| 平台 | **管理员（Admin）** | 管理这台服务器的用户、内容、举报、注册模式、站点设置、嵌入二维码、审计 |
| 平台 | **用户（User）** | 注册后的普通成员；可聊天、建群、提反馈、（按配置）建项目 |
| 平台 | 访客（Guest，可选） | 只读浏览公告 / 论坛，不能发言 |
| 群 | **群主（Owner）** | 群的所有者：任免群管理员、转让、解散、绑定项目、全部群设置 |
| 群 | 群管理员（Admin） | 公告、禁言、踢人、审核入群、置顶 |
| 群 | 成员（Member） | 发言、传文件等 |
| 社区 | 版主（Moderator） | 指定论坛板块的审核、加精、移动、删帖 |
| 项目 | 项目负责人 / 开发者 / 测试 / 只读 | 项目内角色；与平台管理员不重叠 |

> 一个用户可以在不同群有不同身份（A 群群主、B 群成员），平台管理员身份全局有效。

### 3.2 权限矩阵（节选，完整表在 `docs/permissions.md`）

| 能力 | 管理员 | 用户 | 群主 | 群管理员 | 版主 |
|---|---|---|---|---|---|
| 注册 / 登录 / 私聊 | ✓ | ✓ | ✓ | ✓ | ✓ |
| 建群 / 建项目 | ✓ | ✓（可配置） | ✓ | ✓ | — |
| 群设置、公告、禁言、踢人 | ✓（可介入） | — | ✓ | ✓ | — |
| 任命群管理员 / 转让群主 / 解散群 | — | — | ✓ | — | — |
| **绑定项目到本群** | 可介入 | — | ✓（+ 项目负责人确认） | ✓（+ 项目负责人确认） | — |
| 删除本群他人消息 | ✓（记审计） | — | ✓ | ✓（本群） | — |
| 用户管理（禁言、封禁、重置密码） | ✓ | — | — | — | — |
| 站点设置 / 注册模式 / 嵌入代码 / 推送配置 | ✓ | — | — | — | — |
| 举报与内容审核 | ✓ | — | 本群 | 本群 | 指定板块 |
| 反馈转任务 | ✓ | 项目成员 | 项目成员 | 项目成员 | — |

**隐私边界**：管理员**不能**随手翻看普通私聊；只有被举报消息经审核流程可见，且操作写入审计日志。

---

## 4. 功能全景

![Hearth 功能思维导图 v0.2](Hearth-功能思维导图-v0.2.png)

七个分支：即时通讯、社区与反馈、研发协作、连接与注册、账号与平台、客户端、技术底座。v0.2 新增/修改：**连接与注册**整支（空壳、扫码、嵌入二维码）、**项目 ↔ 群**、**角色**（管理员/用户/群主/群管理员）、**系统通知**、**兼容降级**、技术底座从 Node 栈改为 Go 单二进制。

---

## 5. 连接、注册与可嵌入二维码

### 5.1 客户端是空壳（核心设定）

- 客户端**不硬编码**任何服务器地址、不预置账号体系。
- 首次启动进入“连接服务器”：
  1. **扫码**（主路径）：扫部署方给出的服务器二维码 / 邀请二维码；
  2. 手动输入 `https://` 地址（备用，也支持从剪贴板识别）；
  3. 探测 `GET {server}/api/v1/instance`，显示服务器名、图标、简介、版本与注册方式；
  4. 确认后进入该服务器的登录 / 注册页。
- **多服务器档案**：像邮件客户端一样保存多个服务器档案，各档案下账号、会话、通知各自独立，可切换 / 移除。官方 App 一个安装包服务所有部署方。
- **深链**：`hearth://connect?u=<urlencode(baseUrl)>&i=<invite>`；同时接受 `https://<server>/connect`（给网页二维码用）。扫码后先校验、再让用户确认，不自动登录。
- 仅本地开发允许 `http://`；正式环境要求 HTTPS。

### 5.2 服务器元信息接口

```http
GET /api/v1/instance
```

```json
{
  "name": "星海社区",
  "description": "面向开发者的交流社区",
  "logo": "https://chat.example.com/static/logo.png",
  "url": "https://chat.example.com",
  "version": "0.1.0",
  "registration": "open | invite | approval | closed",
  "invite_required": false,
  "min_client_version": "0.1.0",
  "features": ["chat", "voice", "video", "projects", "feedback", "forum"],
  "push": { "harmony": "relay | self | off" },
  "embed": true
}
```

- 客户端先读 `registration`：
  - `open` → 显示“注册”入口；
  - `invite` → 显示邀请码输入 / 扫邀请二维码；
  - `approval` → 提交申请，等管理员审核；
  - `closed` → 只显示登录（由管理员建号）。
- 服务端可下发 `min_client_version` 与 `announcement`（维护公告）。

### 5.3 可嵌入的实时二维码（要的“复制一段 HTML”）

**公开页面**：`GET {server}/embed/connect`（无需登录，专门给 iframe 用）

- 内容：站点图标 + 名称 + 一枚连接二维码（内容 `hearth://connect?u=...`，网页访客可直接扫）+ 一句话“用 Hearth App 扫码连接”。
- 支持参数：`?theme=auto|light|dark`、`?lang=zh|en`、`?invite=1`。
- **实时**：
  - 每 30 秒拉一次 `/api/v1/instance`（或走 SSE `/embed/connect/events`）；服务器地址、名称、在线状态、邀请码变化时立即重绘二维码与文案；
  - 服务器维护时显示“暂时不可用”，恢复后自动恢复；
  - `?invite=1` 且站点开启轮换邀请时，展示当前邀请二维码（默认 TTL 120 秒、默认一次性），到期自动换新。
- 技术：二维码由随包自托管的 JS 库生成（不引外部 CDN），支持浅色/深色与 `prefers-color-scheme`；页面轻量（估计 < 50 KB）。
- **管理员后台 → 设置 → 部署 → 嵌入二维码** 直接给出可复制代码：

```html
<!-- 复制到任意网页即可显示实时二维码 -->
<iframe src="https://chat.example.com/embed/connect"
        width="320" height="420" frameborder="0"
        style="border:0;border-radius:20px"
        title="Hearth 连接二维码"></iframe>
```

- 复制按钮一键复制；页面同时给出“下载二维码 PNG”（静态站点备用）与“服务器地址”文本。
- **安全**：二维码只含服务器 URL（+ 短期邀请码），**不含**令牌或账号；邀请码去重、限流、一次性消费；嵌入页允许被 iframe 嵌入（服务端 `Content-Security-Policy: frame-ancestors` 由管理员配置，默认 `*`，可限定域名）。
- 后续可选：`<script src=".../embed/connect.js" data-server="...">` 脚本方式（M2 视需要）。

### 5.4 注册与登录（由服务器决定）

- 后台开关：开放注册 / 邀请码 / 申请审核 / 关闭。
- 可选：邮箱验证（需配置 SMTP）、新用户默认角色、是否允许建群 / 建项目、是否公开用户目录。
- 登录：用户名或邮箱 + 密码；可选 2FA（TOTP）；找回密码（SMTP）；管理员可代为建号、发邀请码、审核申请。
- 首次部署带**初始化向导**：填站点名、管理员账号、URL、注册方式、Logo → 生成“连接二维码 / 嵌入代码”。

### 5.5 自托管交付

- 产物：`hearth` 单二进制（Linux amd64 / arm64，内嵌 Web 静态资源）+ 可选 `docker compose`（server；可选 postgres、coturn）。
- 默认 SQLite（WAL）；可选 PostgreSQL；上传文件落本地目录（或 S3 兼容存储）。
- 安装三步：下载 → 写配置（URL、管理员、数据目录）→ 启动（systemd 或 compose）→ 打开后台拿嵌入代码。
- 提供 `docs/self-hosting.md`、升级与备份说明、反向代理（Nginx / Caddy）示例。

---

## 6. 模块详述

### 6.1 即时通讯

- **会话**：单聊、群聊、频道（公告型）、话题（群内子帖）、Bot 会话、系统会话（通知）。
- **消息**：文本 / Markdown（安全渲染）/ 图片（缩略图）/ 语音（录播转 Ogg/Opus 或 AAC）/ 视频（MP4/H.264，通用性优先）/ 文件 / 位置 / 卡片（链接、任务、反馈、项目）。
- **操作**：引用回复、转发（合并转发）、撤回（2 分钟内可配）、编辑、置顶、收藏、搜索、未读计数、草稿。
- **状态**：已读回执（可关）、在线状态（可隐）、多端同步、消息漫游、离线补拉（游标）、断线重连。
- **群管理（群主 / 群管理员）**：群资料、头像、公告、入群方式（自由 / 审核 / 邀请）、禁言（单人/全员）、踢人、批量移除、指定群管理员、转让群主、解散群、群文件、群链接、成员列表与角色。
- **关系**：好友申请、备注、分组、黑名单、举报。
- **开放**：Bot（Webhook + 指令）/ 入站/出站 Webhook（M3）；所有消息事件可订阅。
- **体验**：消息分页、图片查看器、语音条、@ 提醒、输入中状态（可关）。

### 6.2 社区与反馈

- **反馈提交**：类型（缺陷 / 建议 / 问题）、描述、截图附件、**自动附带**设备型号、系统版本、App 版本、当前服务器、可选日志包（用户勾选才上传）；敏感信息可预览后删改。
- **流转**：待受理 → 已确认 → 修复中 → 待验证 → 已完成 / 不处理（可自定义状态）。
- **互动**：评论（可带图）、点赞/投票、合并去重、订阅、相关反馈、公开 / 私密（对管理员可见）。
- **转任务闭环**：一键把反馈转为项目任务（保留附件与反馈链接）；任务状态变化自动回写反馈状态与告知反馈人。
- **论坛**：板块、主题、回帖、楼层、精华、置顶、锁帖、审核（敏感词可选）、@ 与订阅。
- **公告 / 更新日志 / 下载中心**：公告可带富文本与附件；更新日志按版本（与项目版本/里程碑联动）；下载中心按平台列出安装包与校验和。
- **用户主页**：昵称、头像、简介、发帖与反馈记录、加入的群（可隐）。

### 6.3 研发协作

- **项目**：成员与角色（负责人 / 开发者 / 测试 / 只读）、项目模板、模块、标签、工作流（状态机可配）、图标色。
- **工作项**：需求 / 任务 / 缺陷 / 测试用例 / 子任务 / 依赖；字段：标题、描述、负责人、优先级、严重度、截止日期、工时、验收标准、关联反馈、关联群消息。
- **视图**：看板（拖拽改状态）、列表、表格（可筛选排序）、日历、甘特（M3）；筛选器与保存视图。
- **迭代与版本**：Sprint（待办池、承诺、燃尽（M3））、里程碑、发布检查单、更新日志生成。
- **流程**：评审（指定评审人）、验收、超期提醒、自动化规则（状态变 → 通知 / 派单）。
- **文档**：Wiki 页树、Markdown、模板、历史版本、评论。
- **集成与报表**：Git 仓库 / PR 事件（M3）、Webhook、任务统计 / 燃尽 / 导出（CSV）。
- **项目 ↔ 群（重点）**：
  - 一个项目可绑定 **1 个主群**，以及若干“关联群”（可配是否实时播报）；
  - 绑定操作：项目设置 → 关联群 → 选群 → **群主 / 群管理员同意**（群内弹出确认卡片）→ 建立绑定；
  - 绑定后：
    - 群顶部固定**项目卡片**（项目名、进度条、负责人、进入项目入口）；
    - 项目 Bot 按事件向群播报（新任务、指派、状态变化、临期、版本发布；事件可勾选）；
    - 群内支持 `/task 标题 @人 截止日` 建任务；“右键消息 → 创建任务”，自动带消息引用与上下文链接；
    - 在任务里可“发到群聊讨论”，回到群里继续聊；
  - **权限边界**：进群 ≠ 自动进项目（默认仅可查看/申请加入）；项目负责人可放开“群成员可参与/认领”；退群只影响个人通知，不影响项目；
  - **解绑**：项目负责人或群主可解除；解除后 Bot 停止播报，项目卡片失效。
  
### 6.4 账号与平台

- 账号：注册、登录、退出、找回密码、改资料、修改密码、2FA、会话管理（查看并踢下线设备）。
- 团队空间（可选组织层）：一个服务器可建多个空间；空间内成员、群、项目归属；空间管理员（可配）。个人默认空间 = 全局。
- 设置：主题（浅 / 深 / 跟随系统）、语言（中 / 英）、通知与免打扰、隐私（在线、已读）、快捷键、存储与缓存。
- 管理后台：概览、用户（角色 / 禁言 / 封禁 / 重置密码 / 邀请码）、注册审核队列、内容举报、公告、站点设置、嵌入二维码、推送配置、审计日志、备份/导出。
- 安全：JWT（access 短 + refresh 长，可撤销）、密码哈希（Argon2id/bcrypt）、登录/发帖/邀请码限流、上传类型校验、审计日志。

---

## 7. 通知系统（软件调系统通知 + 后端适配）

### 7.1 原则

- **不接 QQ / 不接第三方推送桥**。五个客户端各自调系统通知；后端的职责是把事件正确路由到各端，并处理去重、折叠、重试、偏好和离线补发。
- 在线状态优先用 WebSocket 直推；离线时按平台走系统推送；两者共用同一个通知事件。
- 事件来源：私聊 / 群聊 @、新消息（可关）、任务指派与状态变化、临期、反馈状态、公告、版本发布、项目播报。

### 7.2 通知服务

```
domain events → NotificationService
  ├─ 合并/去重/折叠（同一会话或任务只保留最新一条）
  ├─ 读取用户偏好（免打扰、静音群/项目、@我必达）
  ├─ 渠道：WebSocket（应用内） / FCM / 厂商推送 / Harmony Push / Web Push / 桌面本地
  └─ 重试队列、送达/失败记录（可选）
```

后端接口（Go）：`Notifier` 接口 + 各平台 `PushProvider` 实现；每个实例可配置启用哪些；未配置则该渠道降级为“打开 App 时补拉”。

### 7.3 HarmonyOS 通知（重点，已按官网核对）

鸿蒙的通知分两层（官方文档：Notification Kit 简介 / 通知概览）：

1. **应用进程存活时**（前台或后台尚有进程）：用 **Notification Kit** 发本地通知（`notificationManager.publish`）。
   - 需先请求通知授权：`requestEnableNotification()`；用户拒绝后无法再次弹窗，可用 **`openNotificationSettingsWithResult`**（官方新增的半模态通知管理入口）引导用户开启。
   - 支持渠道、角标、分组、横幅等（按系统能力，旧版本自动退化）。
2. **应用进程被系统清理后**：本地通知通道关闭，**必须接入 Push Kit** 由云端下发。
   - 接入前置（官方“Push Kit 使用入门”）：开通推送服务、**应用签名**（手动签名；DevEco Studio 6.0.0 Beta5 起支持自动签名）、在 AGC 创建应用、服务端用**服务账号**生成鉴权令牌、客户端获取 **Push Token**。
   - 通知分类：需申请**通知消息自分类权益**；未开通用权益或 `category` 不匹配时，消息默认归为“资讯营销类”，受**每设备每日 2 或 5 条**的频控——所以我们的 IM 通知必须申请相应场景化权益（即时通讯类）。
   - 服务端调用 Push Kit REST API 发消息；客户端 `pushService.getToken()` 取 token 上报给后端。

**自托管的现实问题（必须提前定）**：Push Kit 绑定的是“发布这个应用”的 AGC 项目与签名。开源版官方客户端只有一个安装包，Push 能力属于项目发布者；别人的后端拿不到这份服务账号凭证。因此：

- **方案 A（推荐，M2/M3 实施）**：项目方提供一个轻量的**推送中继**（开源、可自部署）：自托管后端 → 中继 → Push Kit。设备把 Push Token 与所属服务器绑定；中继只做转发与投递状态，不存消息正文；后端用实例凭证调用中继。
- **方案 B**：部署者用官方源码自行构建、自行 AGC 签名并发布自己的 App，后端配自己的 AGC 凭证。
- **降级**：没有推送时，App 内未读 + 打开时补拉 + 前台本地通知照常工作；鸿蒙端在 M2 先做本地通知，Push Kit 看权益与中继进度。

**后端设计**：`HarmonyPushProvider`（配置：AGC 项目、服务账号密钥、相对路径或中继地址）；设备表 `push_subscriptions(user_id, platform, token, instance_id, updated_at)`；发送时按 `push` 配置选“直连 / 中继 / 关闭”。

### 7.4 Android / 桌面 / Web

- **Android**：FCM（依赖 Google 服务）或华为/荣耀/小米/OPPO/vivo 厂商通道（各自需应用登记）；v1 先 WebSocket 在线推送 + 本地通知 + 打开补拉，厂商推送 M3 接。
- **Windows / Linux**：Tauri 通知插件（系统托盘提示）；应用运行时走 WS，未运行则下次启动补拉。
- **Web**：浏览器 Notification API（页面在前台/后台有 Service Worker 时）；Web Push 需 VAPID（可选，M3）。

### 7.5 偏好

每类事件开关（@我 / 私聊 / 群消息 / 任务 / 反馈 / 公告）、免打扰时段、单群静音、单项目静音、@ 我必达（可设例外）。所有端共用后端存的通知偏好。

---

## 8. 多端与鸿蒙新特性

### 8.1 五端顺序与职责

| 端 | 技术 | 优先级 | 备注 |
|---|---|---|---|
| Web | React + TypeScript + Vite + Tailwind | **M1，功能最全** | 响应式、可装为 PWA；管理后台也在这 |
| HarmonyOS NEXT | ArkTS / ArkUI 原生 | **M2** | 沉浸光感、扫码、本地通知；Push Kit 见第 7.3 |
| Android | Kotlin + Jetpack Compose | M3 | minSdk 24，edge-to-edge，WebView 通话模块 |
| Windows / Linux | Tauri 2 | M3 | 托盘、多窗口、系统通知、自更新 |
| 同步 | — | 贯穿 | 游标补拉、多端已读、离线缓存 |

### 8.2 HarmonyOS（已按官网核对，2026-12-18）

**环境事实**
- 本机 SDK：**HarmonyOS 5.1.0，API 18**（`sdk-pkg.json`: platformVersion 5.1.0 / apiVersion 18；发布时间 2025-06-11）。
- 官网版本表（2026-12-18 核对）：当前推荐 **26.0.0**（2026-08-28/29，API 26.0.0，DevEco Studio 26.0.0）；最新尝鲜 **26.0.1**（2026-11-30，API 26.0.1）；中间还有 6.1.1(24)、6.1.0(23)、6.0.2(22)……以及本机的 5.1.0(18)。
- 结论：**构建前把 DevEco Studio / SDK 升到 26.0.0（推荐）**；本机 SDK 18 没有下面 API 26 的新能力。

**26.0.0 / 26.0.1 里值得用、且要按 API 判断的**
- **沉浸光感（API 26 新增）**：`@kit.ArkUI` 的 `uiMaterial`：`systemMaterial(new uiMaterial.ImmersiveMaterial({ style: uiMaterial.ImmersiveStyle.REGULAR }))` 组件通用属性；带光感交互反馈（`LightEffectOptions`）；效果随设备算力分档自适应，并提供设备是否支持 ImmersiveMaterial 的查询。只建议用于局部容器（导航栏、底部面板、卡片），不要整页铺。
- **系统材质/HDS 材质（API 23 起）**：`uiDesign` 的 `MaterialType.IMMERSIVE`（新材质）。
- **Notification Kit 增强（26.0.0）**：`openNotificationSettingsWithResult` 半模态拉起通知设置；通知管理、显示效果增强。
- **ArkWeb Chromium 132 → 144（26.0.0）**：对 WebRTC、媒体和新 Web API 更友好——共享的通话模块直接受益。
- 26.0.1 增量较小（ArkTS Map 新方法、NavDestination 预加载、扩展动画 C API、USB 管理、卷管理、打印机白名单等），我们基本用不到，**默认 26.0.0 即可**。

**旧 SDK 也能用的基础能力（兼容底线用）**
- 沉浸式两方案（官方指南《开发应用沉浸式效果》）：
  1. **组件安全区方案（默认推荐）**：窗口保持安全区布局，背景/大图用 `expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])` 延伸到状态栏、导航条；交互元素留在安全区。
  2. **窗口全屏方案**：`setWindowLayoutFullScreen(true)` + `getWindowAvoidArea()` / `on('avoidAreaChange')` 动态避让；适合聊天页让消息区滚到状态栏下、输入栏按避让区加 padding。
- 状态管理 V2（API 12+）、`LazyForEach`、Navigation、自定义转场、模糊 `backdropBlur`、深色模式、断点布局（API 10+）。
- **ArkWeb 里的 WebRTC（API 9+）**：`<Web>` 组件通过 `onPermissionRequest` 授权摄像头/麦克风，网页内 `navigator.mediaDevices.getUserMedia()` 可直接用——所以通话模块可复用 Web 版。
- Scan Kit（扫码连接）、PhotoPicker / 相机（发图、扫二维码）、Share Kit、ReminderAgent（任务截止提醒）、Form Kit 服务卡片、Live View Kit 实况窗（M3 后可做“通话中 / 上传任务”实况）、Navigation/Router 深链（`hearth://` 拉起）。

**兼容策略（“兼容性要好”）**
- 构建：SDK 26.0.0；`compatibleSdkVersion` 建议保持 **5.0.0(12)**（覆盖 HarmonyOS 5 起的设备），target 26.0.0。
- 新特性一律**能力判断后再用**：`deviceInfo.sdkApiVersion` / `canIUse`（以及设备是否支持沉浸材质）；不支持时退回纯色/渐变顶栏 + `backdropBlur`。
- 导航栏：滚动前透明 + 渐变；滚动后（API≥26）切换沉浸材质，低版本用半透明背景替代。
- 沉浸：默认用组件安全区方案（`expandSafeArea`）；聊天页用窗口全屏 + 避让区。
- 旧设备不显示新材质、不用新动效；功能（聊天、反馈、任务）不依赖新 API。

**鸿蒙端模块**
- 连接：首次启动扫码 / 手动地址 / 多服务器档案；`hearth://` 深链。
- 主框架：底部 4 Tab（消息 / 社区 / 协作 / 我的）+ 侧边栏/分栏（平板、折叠屏）。
- 消息：会话列表、聊天页（窗口全屏沉浸 + 避让区输入栏）、@、回复、图片、语音、文件、已读。
- 社区 / 协作：反馈、帖子、任务、看板、项目卡片；项目群卡片。
- 通知：本地通知（Notification Kit）+ 权限引导；Push Kit（按 7.3 方案）。
- 发布：AGC 应用、签名、隐私政策与权限声明（相机、麦克风、通知、存储）。

### 8.3 Android / 8.4 桌面 / 8.5 同步

- Android：Compose；edge-to-edge（`WindowCompat.setDecorFitsSystemWindows(false)`）；Foreground Service 仅用于通话；WebView 跑共享通话模块；打包 APK/AAB。
- 桌面（Tauri 2）：托盘、系统通知、多窗口、快捷键、拖拽上传、自动更新（可选）、单实例。
- 同步：服务端 `seq` 自增 + 客户端游标；断线重连补拉；已读游标；本地缓存（Web IndexedDB / 移动 SQLite / 桌面 SQLite）；冲突以服务端为准、客户端乐观更新。

---

## 9. 技术架构

### 9.1 总览

```
[Web React]  [HarmonyOS ArkTS]  [Android Compose]  [Desktop Tauri]
        \           |                 |               /
              HTTPS API + WebSocket（/api/v1）
                          │
                 ┌────────┴────────┐
                 │ Go 单二进制服务 │  (内嵌 Web 静态资源)
                 │ HTTP + WS + 任务 │
                 └────────┬────────┘
                          │
          SQLite (默认, WAL) / PostgreSQL (可选)
          本地文件存储 / S3 兼容（可选）
          可选：Nginx 反代、coturn（TURN）、推送中继
```

### 9.2 选型（v0.2 的调整）

| 层 | 选择 | 说明 |
|---|---|---|
| 后端 | **Go**（标准库 + chi 路由 + gorilla/websocket） | 单二进制、内嵌 Web、内存小；一文件部署最省心 |
| 数据 | **SQLite（modernc.org/sqlite，纯 Go，WAL）默认**；PostgreSQL（pgx）可选 | 小社区零运维；大部署换 PG |
| 缓存/队列 | 单实例：进程内 hub + 表驱动重试；多实例再上 Redis（可选） | 111 上不装 Redis |
| 搜索 | SQLite FTS5 / PG 全文 | 不引入 Elasticsearch |
| Web | React 18 + TS + Vite + Tailwind + TanStack Query + Zustand | 构建产物 `embed` 进 Go 二进制 |
| 实时 | WebSocket（JSON 事件，可选二进制帧） | `/api/v1/ws`，鉴权后建连 |
| 媒体 | WebRTC（共享 TS 通话模块）+ 可选 coturn | 见 9.4 |
| 桌面 | Tauri 2 | 不打包 Chromium；复用 Web 前端 |
| 安卓 | Kotlin + Compose | 原生壳 + WebView 通话模块 |
| 鸿蒙 | ArkTS / ArkUI | 原生 |
| 组织 | 单仓库：`server/ web/ desktop/ android/ harmony/ docs/ deploy/ brand/` | 一个 Issue 追踪 |

**为什么从 Node/NestJS 改为 Go**：4 核 4G 单机 + 自托管“下载就能跑”是硬约束。Go 单二进制无运行时依赖、常驻内存低、SQLite 纯 Go 驱动无 CGO；代价是前后端两种语言，用 **OpenAPI 3** 生成 TS 类型与客户端，把接口契约固定住。

### 9.3 数据模型（核心表，节选）

- `users(id, username, email, password_hash, display_name, avatar, role, status, created_at, last_seen_at, settings_json)`
- `servers`：单实例配置存 `instance_settings(k, v)`（站点名、URL、注册模式、嵌入白名单、推送配置等）
- `invite_codes(id, code_hash, created_by, role, expires_at, max_uses, used_count, revoked_at)`
- `groups(id, name, owner_id, avatar, join_mode, created_at)`、`group_members(group_id, user_id, role[owner|admin|member], joined_at, muted_until)`
- `conversations(id, kind[dm|group|channel|thread], ref_id, ...)`、`messages(id, conversation_id, sender_id, seq, kind, body_json, reply_to, created_at, edited_at, deleted_at)`
- `reads(user_id, conversation_id, last_read_seq)`、`reactions`、`pins`、`favorites`
- `friendships`、`blocks`、`reports`
- `projects(id, key, name, owner_id, description, workflow_json, ...)`、`project_members(project_id, user_id, role)`
- `tasks(id, project_id, key, type[req|task|bug|test], title, description, status, assignee_id, priority, severity, due_date, estimate, parent_id, feedback_id, source_message_id, ...)`
- `sprints`、`milestones`、`releases`、`wiki_pages`、`comments`
- `project_group_links(project_id, group_id, is_primary, events_json, created_by)`
- `feedback(id, title, body, type, status, reporter_id, attachments, meta_json, task_id)`、`feedback_votes`、`feedback_comments`
- `attachments(id, storage_key, mime, size, width, height, sha256)`
- `push_subscriptions(user_id, platform[harmony|android|web|desktop], token, instance_id, enabled)`、`notification_prefs(user_id, prefs_json)`
- `audit_logs(id, actor_id, action, target, detail_json, created_at)`

### 9.4 消息、同步与音视频（兼容优先）

- **发送**：客户端生成 `client_msg_id`（幂等）；服务端入库分配 `seq`；事务提交后广播给在线成员；离线走推送 / 补拉。
- **同步**：`GET /api/v1/conversations/{id}/messages?after_seq=` 游标分页；`POST /read` 更新已读；重连后按 seq 补齐。
- **音视频（兼容性重点）**：
  - 标准 **WebRTC**：信令走现有 WS；ICE 服务器 = 服务器自带 STUN + 可选 TURN；**TURN over TLS/TCP 443** 保底（企业网/运营商封 UDP 时仍可通）。
  - 编解码：音频 **Opus**（兼容性最好）；视频 **H.264** 为主、VP8 作兜底；不做 AV1。
  - **一套共享通话模块（TS）**：Web 直接用；Tauri WebView 直接用；鸿蒙 `<Web>`（ArkWeb，官方文档确认支持 `getUserMedia`/WebRTC）；安卓 WebView。各端只做权限与回调桥接，减少“五端五套通话栈”的兼容风险。
  - 范围：M4 先 1:1 通话（语音/视频）与屏幕共享（Web/Tauri 先行）；群呼用 SFU（可选 LiveKit/mediasoup，另议）后再做。
  - 降级：视频失败自动转语音；网络差提示；可限制发送分辨率与码率；可配置仅“Wi-Fi 通话”。
  - 资源：111 上 coturn 默认不启用；带宽与 NAT 类型先实测再开。
- **协议版本**：统一 `/api/v1/`；服务端可返回 `min_client_version`；破坏性变更升 `/api/v2`。

### 9.5 安全

- JWT（短 access + 可撤销 refresh）；密码 Argon2id（或 bcrypt）；注册 / 登录 / 发消息 / 邀请码扫描限流；上传校验 MIME + 大小 + 解码校验 + 随机文件名；Markdown 白名单清洗；Bot/Webhook 令牌；审计日志；备份加密（可选）。
- 管理后台仅服务器管理员可进；不提供“查看他人私聊”的后门接口。

---

## 10. 服务器与优化（继续用 111，4C / 3.9 GB）

### 10.1 现状与原则

- 111：4 核、约 3.9 GB 内存、剩余磁盘约 27 GB；已有 Nginx 与其它服务在跑。
- 原则：**单进程、无重依赖、失败可降级**；不引入 Elasticsearch、不装多容器编排、不常驻 Redis（单实例用进程内实现）。

### 10.2 部署形态

- `hearth` 单二进制 → `localhost:8080`；Nginx 反代 + TLS（沿用现有证书方式）；`/ws` 走代理；
- systemd 管理：`Restart=always`、`MemoryMax=512M`、`LimitNOFILE=65535`；
- 数据目录 `/srv/hearth/{data,files}`；配置 `config.toml`（站点 URL、管理员、注册模式、存储路径、推送开关）；
- 可选 Docker Compose（server；如需 PG/coturn 再加对应服务）；
- Web 静态资源内嵌二进制；上传文件不进库，只存路径与元数据。

### 10.3 资源预算（估）

| 项 | 常驻 |
|---|---|
| `hearth` Go 进程 | 80–150 MB |
| SQLite 页缓存 / 临时 | ≤ 64 MB |
| Nginx（已有） | ~20 MB |
| **新增合计** | **约 150–300 MB**（不含其余已跑服务） |

磁盘起步 < 1 GB；上传按磁盘配额控制（默认 20 GB 可调）。< 50 人在线应轻松；200 人以上建议升内存或换 PostgreSQL。

### 10.4 优化清单

- 构建：内嵌静态资源；`GOMEMLIMIT` 约束（如 256MiB）；pprof 仅本地按需打开。
- 上传：单文件默认上限（如 50 MB，可配）；图片服务端缩略图（最长边 2048 再压）；分片上传；按用户/群计算磁盘占用；定期清理孤儿临时文件。
- 查询：复合索引 `(conversation_id, seq)`；游标分页；SQLite `PRAGMA journal_mode=WAL`、合理的 `synchronous`、`busy_timeout`；避免 N+1。
- 推送：WebSocket 只订阅本人会话；心跳 30 s；在线态在内存；单连接内存按千级优化。
- 定时任务（进程内 ticker）：每天 03:30 备份、清理过期邀请码与临时文件、临期任务提醒、过期会话清理。
- 备份：SQLite 在线备份 API 或 `VACUUM INTO` → 压缩 → 本地保留 7 天（重要站点可再拷走/异地）；升级前先备份；`restore` 有文档脚本。
- 静态与传输：Brotli/gzip、长缓存、ETag；Nginx 开 keepalive 与 gzip for ws 关闭（别压 WS）；上传直传磁盘不落内存。
- 观测：`/healthz`、`/metrics`（可选）、logrotate；错误日志不记录密码 / 令牌 / 消息正文。
- 音视频：默认关闭；启用 coturn 才开端口（3478/5349）；111 带宽不足就先只跑 1:1 语音或把 TURN 放到别的小 VPS。
- 不建议：在 111 上跑 CI runner、搜索服务、视频转码队列（太重）。

### 10.5 不做的/以后再看

- 不做多机高可用（单机够）；备份策略先本地 + 手工异地；
- 对象存储（S3）留接口（M3），默认本地盘；
- 监控告警（Uptime Kuma 之类）看已有条件，不占用内存硬塞。

---

## 11. 里程碑

| 阶段 | 周期（估） | 内容 | 验收 |
|---|---|---|---|
| M0 | 1–2 周 | 设计冻结；OpenAPI 契约；Go 骨架（auth、WS、SQLite）；设计 token 与 logo；**升级 DevEco Studio/SDK 到 26.0.0** 并跑通一个沉浸光感 Demo | 能构建、能注册登录、WS 通 |
| **M1（Web 全功能闭环）** | 4–6 周 | 连接页与多服务器、注册模式/邀请码/审核、管理员/用户/群主/群管理、单聊/群聊（文本、图片、文件、引用、撤回、已读、@）、好友、系统通知（站内/浏览器）、反馈、论坛、项目/任务/看板、**项目↔群绑定**、后台（用户、注册、嵌入二维码、推送配置） | 一台 111 上两个真实账号能完成：注册→加群→聊天→提反馈→转任务→项目群里看到播报 |
| **M2（鸿蒙）** | 4–6 周 | 扫码连接、多服务器、聊天、社区/协作页、本地通知、沉浸光感（API 26）与旧设备降级、下载/更新日志入口 | 真机扫码连 111；收发消息；收到本地通知；低版本设备回退正常 |
| M3（安卓 + 桌面 + 推送） | 4–6 周 | Android（Compose+WebView 通话壳）、Windows/Linux（Tauri 2）、FCM/厂商推送适配、桌面前台通知、论坛增强、Wiki、迭代、报表 | 三端可安装登录聊天；推送可到 |
| M4 | 持续 | 音视频（1:1 → 群 SFU）、屏幕共享、Bot/API、实况窗/服务卡片、联邦/加密评估、i18n | 跨端通话打通；延迟/失败率有基线 |

> 每周在群里发一条进度 + 截图；每个 M 结束做一次端到端验收和一次安全自检。

---

## 12. 开源策略

- **许可证建议：Apache-2.0**（宽松、商用友好）。若你更希望“改了再分发也必须开源”，可改 **AGPL-3.0**——这一点需要你拍板（见第 13 章）。依赖一律选兼容许可证（MIT/Apache/BSD）。
- 仓库：单仓 `hearth`，目录 `server/ web/ desktop/ android/ harmony/ docs/ deploy/ brand/`；
- 贡献：`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、Issue/PR 模板、DCO 签名、提交规范；CI（GitHub Actions）：`go test`、`go vet`、`web build + tsc`、镜像与二进制构建。
- 发布物：Linux amd64/arm64 二进制 + SHA256、Docker 镜像、桌面安装包、APK、鸿蒙 HAP（应用市场或官网分发说明）。
- 文档：部署指南、从零连接到服务器、管理后台、角色权限、API 参考、贡献指南、安全报告渠道。
- 品牌：代码 / 发布物统一 **Hearth**；README 注明 “Hearth is an open-source project; 部署与运营由各实例管理者负责”。不使用 LegacyProject 名称与本项目旧素材。
- 官方演示实例（可选）：优先用邀请码注册 + 人工审核，跑在 111 上（或另一个小机器），给 README 提供“体验服务器”二维码。
- 社区支持：GitHub Discussions / Releases；不在后端内置“举报到官方”的硬编码（可配置）。

---

## 13. 待拍板

1. 名字定 **Hearth** 吗？（备选：Atrium、Commons；现在改成本最低）
2. 许可证：**Apache-2.0** 还是 **AGPL-3.0**？
3. 鸿蒙推送：接受“项目方推送中继 + 官网包”的方案 A 吗？（M2 先本地通知，M3 前定）
4. 音视频放在 M4 可以吗？还是提前到 M2/M3？（会拖慢其它功能）
5. 默认注册策略：各实例自定；官方演示站建议邀请码 + 审核——是否照此？
6. 邮箱验证 / 找回密码是否 M1 就做（需要你提供 SMTP 或让部署者自填）？
7. 是否需要 iOS（暂未列入）？
8. 语音/视频是否允许“仅 Wi-Fi / 关闭自动下载媒体”等默认省流策略（建议默认开）？

---

## 14. 风险与对策

| 风险 | 对策 |
|---|---|
| 功能面广、单人维护 | M1 只做闭环，论坛/甘特/Wiki 等排 M3；每周里程碑验收 |
| 鸿蒙新旧 API 差异 | SDK 26.0.0 构建、min API 12、能力判断 + 降级；真机回归（新机 + HarmonyOS 5 旧机） |
| Push Kit 权益 / 签名 / 频控 | 提前申请自分类权益；按 7.3 方案，M2 先行本地通知 |
| 音视频在复杂网络失败 | TURN over TLS 443 + TCP；Opus/H.264；失败降级语音；先小范围实测 |
| 自托管升级踩坑 | 每次升级前自动备份；迁移脚本幂等；回滚说明 |
| 开源合规与品牌 | 采用宽松许可证并做依赖清单；不夹带旧项目素材；SECURITY.md |
| 111 内存/带宽吃紧 | 单二进制 + SQLite + 限额；默认关音视频；资源监控与升级阈值（>512 MB / >50 在线 抽查） |
| 垃圾注册 / 滥用 | 邀请码、审核、限流、验证码（M3）；管理员一键封禁与审计 |

---

## 附录 A：HarmonyOS 官方文档核对记录（2026-12-18）

- 版本清单（所有 HarmonyOS 开发套件版本）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-allversion>  
  → 26.0.1（2026/11/30，尝鲜）、26.0.0（2026/08/28，推荐）、6.1.1(24)、6.1.0(23)、…、5.1.0(18, 2025/06/11)。
- 26.0.0 概览（含“组件材质效果、沉浸光感、状态管理 V2 组件、Notification Kit 增强、ArkWeb Chromium 132→144”）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2600>
- 26.0.1 概览：<https://developer.huawei.com/consumer/cn/doc/harmonyos-releases/overview-2601>
- 沉浸光感指南：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/arkts-immersive-light-sense-overview>
- 沉浸材质 API（`uiMaterial`，起始 26.0.0）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-references/arkts-apis-uimaterial>
- 沉浸式效果开发指南（组件安全区 / 窗口全屏两方案）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/arkts-develop-apply-immersive-effects>
- `expandSafeArea` 通用属性：<https://developer.huawei.com/consumer/cn/doc/harmonyos-references/ts-universal-attributes-expand-safe-area>
- Notification Kit 概览（进程存活本地通知；进程终止需 Push Kit）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/notification-overview>
- 通知授权（`requestEnableNotification` / `openNotificationSettingsWithResult`）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/notification-enable>
- Push Kit 使用入门（AGC、签名、自分类权益、服务账号）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/push-gettingstart>
- Push 通知消息（未开权益默认资讯营销类、每设备每日 2/5 条频控）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/push-send-alert>
- ArkWeb 摄像头/麦克风（W3C `getUserMedia`、`onPermissionRequest`）：<https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/web-rtc>
