<p align="center">
  <img src="brand/hearth-logo-primary.png" alt="Hearth" width="420">
</p>

<p align="center">
  <b>自托管的一体化协作平台</b>：QQ 式即时通讯 · 社区反馈 · 论坛与公告 · 研发项目协作 · Agent 接入（MCP / OpenAPI）
</p>

<p align="center">
  Apache-2.0 许可 · Go 单二进制 · 内嵌 Web · SQLite
</p>

## 在线演示

演示地址占位：<https://demo.hearth.example.com/>。实际部署地址与运营策略由各实例管理者自行决定。

## 这是什么

Hearth（炉火）把团队每天要用的沟通和协作放进一个可以自己部署的系统里：

- **即时通讯**：群聊与私聊、@提及、引用、编辑、撤回/删除、图片与文件附件（50MB）、已读状态、未读数、WebSocket 实时事件、消息幂等发送；群主/管理员/成员角色、任命/转让/解散。
- **1:1 语音 / 视频通话**：浏览器 WebRTC，STUN/TURN 可配置，信令走现有 WebSocket；来电弹窗、静音、关摄像头、计时、挂断。
- **社区反馈**：bug/建议/提问、投票、评论、状态流转、一键转为项目任务并回写反馈。
- **论坛 / 公告 / 版本发布**：分类帖子、回帖、置顶/锁帖；管理员发布公告与带下载资产的版本。
- **群目录与邀请注册**：群可设置目录可见性与开放/审批/仅邀请三种加入方式；群目录支持搜索、直接加入与入群申请审批；邀请链接落地页提供只填显示名与密码的快速注册，用户名可自动生成。
- **研发协作**：项目、任务看板（todo/in_progress/review/done 可配置）、优先级、类型、负责人、到期、成员与角色；项目普通成员只能领取任务或标记完成，修改标题/优先级/删除任务与反馈状态流转仍限 owner/admin；**项目绑定群聊**后任务事件自动以 `[Hearth]` 机器人消息播报到群里。
- **机器人**：每个 Agent 是独立账号；任意登录用户可创建自己的机器人（每个账号最多 10 个）；令牌按 scope 授权；管理员可在「机器人」页查看全部机器人、所有者与令牌；同时提供 **MCP（Streamable HTTP）** 与 **OpenAPI 3 / REST**。按用途分为 **帮助用户操控（delegated）**、**设置（settings scope，仅管理员签发）**、**独立账号（standalone）** 三类，见 [Agent 接入指南](docs/AGENT_INTEGRATION.md)。
- **多端**：Web、Android、HarmonyOS NEXT、Windows/Linux 桌面。Android 与 HarmonyOS 客户端内置同一份 SPA 前端，连接时只把服务器地址注入为 API/WebSocket 后端，不再从服务器下载整站界面；桌面端仍加载服务器 Web 界面。首次扫码/输入服务器地址即可连接任意自托管 Hearth。
- **邮箱验证与找回密码**：管理员可在后台配置 SMTP 发信邮箱与授权码/密码，并选择是否强制注册邮箱验证；开启后注册需验证 6 位邮箱验证码，关闭后邮箱可选。登录页提供「忘记密码」，通过邮箱验证码重置后旧会话全部失效。验证码 10 分钟有效、60 秒冷却、同一邮箱每小时最多 5 次。
- **首次部署初始化**：服务器初始化向导是实例级、一次性的——仅在部署完成后对平台管理员自动显示，完成（或跳过）后入口永久收起，其他账号与后续登录都不会再看到。之后站点配置在「管理后台」完成。
- **权限模型**：`admin` 平台管理员拥有全部平台设置；`moderator` 普通管理员可创建/管理群聊、项目与任务、使用机器人，但不能读取或修改平台设置；项目内按 owner / admin / member 三档区分，普通成员仅能领取任务或标记完成；`user` 普通用户可使用消息、私聊、反馈、论坛、通知等成员功能，可创建自己的机器人（最多 10 个），不能创建群聊，也不能使用项目。
- **移动端加速**：启动时先渲染本地缓存的账号与站点信息并后台校验；路由按需加载；WebSocket 断开时自动用短间隔轮询补偿消息与通知；头像上传前框选裁剪为 512×512，聊天大图本地压缩后再上传；附件按内容哈希长期缓存。
- **管理后台**：站点设置、注册模式（open / invite / approval / closed）、邀请码、注册审核、用户（新建、强制首登改密、软注销）、Agent 与令牌、审计日志、嵌入连接页与连接二维码；会话列表支持隐藏（不删除消息，新消息自动重新浮现）；反馈与论坛支持按权限删除（软删/审计）；公告支持顶部横幅；版本发布向全员落站内通知。

## 已实现 vs 规划中

| 状态 | 能力 |
|---|---|
| ✅ 已实现 | 群聊 / 私聊、@ 提及、引用、编辑、撤回、图片与文件附件、已读回执；1:1 语音/视频通话；社区反馈（投票、评论、状态、转任务）；论坛；公告与版本发布；项目 / 任务看板 / 绑定群播报；Agent 账号、令牌 scope、MCP 与 OpenAPI；三层角色权限；服务器一次性初始化向导；邮箱验证与找回密码；嵌入二维码与客户端下载；WebSocket 实时通知 + 轮询兜底；头像框选裁剪与上传前图片压缩；Android / HarmonyOS / Windows / Linux / Web 客户端 |
| 🧭 内容入口 | **社区反馈**=可跟踪处理的 bug/建议/提问；**论坛**=开放式讨论、经验分享与问答；**公告**=全站正式通知（管理后台发布）；**版本发布**=更新说明与下载资产 |
| 🗺️ 规划中 | 频道 / 话题、语音/视频消息、位置、转发、置顶、收藏、消息全文搜索、好友/黑名单、甘特/日历/迭代/里程碑/工作流/评审、文档、代码仓库集成、站点统计、发布计划与任务关联 |

## 架构

```
┌─────────────────────────────────────────────────────────────┐
│ Web (React SPA)  Android WebView  HarmonyOS ArkWeb  Tauri       │
│       同一套响应式业务 UI；原生壳负责连接/扫码/通知/权限/文件     │
└──────────────┬───────────────────────────────┬──────────────┘
               │ REST /api/v1 · OpenAPI        │ WebSocket (/api/v1/ws)
               │ MCP /mcp                      │ WebRTC 信令 + 实时事件
┌──────────────▼───────────────────────────────▼──────────────┐
│ Go 单二进制（net/http + SQLite WAL + 本地文件存储）              │
│  人类账号 · 群/消息 · 反馈/论坛 · 项目/任务 · 通知 · 审计        │
│  Agent 账号 + scope 令牌 · MCP · OpenAPI · 搜索 · 嵌入二维码页   │
└─────────────────────────────────────────────────────────────┘
```

**关于"共享 Web 核心 + 原生壳"的决定**：设计文档 v0.2 曾设想鸿蒙 ArkTS 与 Android Compose 各自实现原生页面。当前采用共享 Web SPA + 原生外壳的混合架构：Android/HarmonyOS 把 SPA 构建产物打包在应用内，从本地安全来源加载，服务器只作为 REST/WebSocket/文件后端；原生层提供扫码连接、服务器切换、本地通知、权限与文件选择。桌面端与浏览器仍直接加载服务器 SPA。手机端不是纯原生渲染；前端版本随应用发布，不再被远端站点单方面升级。

## 仓库结构

| 路径 | 内容 |
|---|---|
| [`server/`](server/) | Go 后端：全部 REST/WS/MCP/OpenAPI/嵌入二维码页，内嵌 Web 构建产物 |
| [`web/`](web/) | React 18 + TypeScript + Vite 单页应用（桌面与手机自适应） |
| [`android/`](android/) | Kotlin + Jetpack Compose 外壳（内置 SPA + WebView + ZXing 扫码 + 本地通知桥） |
| [`harmony/`](harmony/) | HarmonyOS NEXT ArkTS 外壳（内置 SPA + ArkWeb + Scan Kit + Notification Kit） |
| [`desktop/`](desktop/) | Tauri 2 桌面外壳（Windows / Linux） |
| [`deploy/`](deploy/) | Dockerfile、docker-compose、systemd 单元、nginx 配置 |
| [`scripts/`](scripts/) | 构建脚本、演示数据播种脚本 |
| [`docs/`](docs/) | API 契约、部署指南、Agent 接入指南、构建环境记录 |
| [`brand/`](brand/) | Hearth 品牌资源（SVG/PNG） |
| [`Hearth-产品设计文档-v0.2.md`](Hearth-产品设计文档-v0.2.md) | 产品设计文档 |
| [`Hearth-功能思维导图-v0.2.png`](Hearth-功能思维导图-v0.2.png) | 功能思维导图 |

## 快速开始

依赖：Go 1.27+（见 server/go.mod）、Node 20+（验证用 22）。构建脚本会构建 Web、复制进 `server/static`、编译内嵌静态资源的单二进制：

```bash
./scripts/build.sh                 # 产物：server/bin/hearth
HEARTH_ADDR=:8080 \
HEARTH_DB=./hearth.db HEARTH_DATA=./data \
HEARTH_URL=http://localhost:8080 \
HEARTH_ADMIN_USER=admin HEARTH_ADMIN_PASSWORD='改成你的长密码' \
./server/bin/hearth
```

- 首次启动自动建表、创建管理员（默认 `admin` / `admin12345`，**上线必须改**）和系统账号 `hearth`。
- 打开 `http://localhost:8080`；默认 `open` 只适合本地开发，生产请改成 `approval` 或 `invite` 并配好 HTTPS。
- 部署到服务器：见 [部署指南](docs/DEPLOYMENT.md)；Docker：`docker compose -f deploy/docker-compose.yml up --build -d`。
- 本地调试数据（可选）：`HEARTH_URL=http://localhost:8080 HEARTH_ADMIN_PASSWORD=... python3 scripts/seed_demo.py`（幂等；不要在生产实例运行）。
- 子路径部署（如在别的域名下复用为 `/hearth/`）：`VITE_BASE=/hearth/ ./scripts/build.sh` 会直接用子路径前端构建单二进制；`HEARTH_URL` 带上子路径，nginx 去前缀转发，配置片段见 [`deploy/nginx-subpath-snippet.conf`](deploy/nginx-subpath-snippet.conf)。改回根路径部署时重新执行不带 `VITE_BASE` 的构建。
- 接用自己的 Cloudflare 域名 / HTTPS：按 [Cloudflare 域名上线指南](docs/CLOUDFLARE_DOMAIN.md) 创建 Tunnel、切根路径并更新 `HEARTH_URL`；应用的「新手向导 → 上线与接入」里也内置了入口。

## Agent 接入

Web 登录后进入**机器人**：创建机器人 → 生成令牌（选 delegated/standalone、scopes、有效期；明文只展示一次）→ 复制 `hth_...`。

- **MCP**：`POST <HEARTH_URL>/mcp`，`Authorization: Bearer hth_...`，支持 `initialize` / `notifications/initialized` / `tools/list` / `tools/call`。
- **OpenAPI**：`<HEARTH_URL>/api/openapi.yaml`（或 `.json`），可直接导入 Postman / Swagger UI。
- **三种用途**：delegated 代表创建者操作（消息以 Agent 署名并带 `onBehalfOf`，权限 = 创建者当前角色 ∩ scopes）；`settings:read/write` 仅管理员创建且调用时仍需是管理员；standalone 是 Agent 自己的独立账号。

完整说明、工具清单、客户端配置与 curl 示例：[`docs/AGENT_INTEGRATION.md`](docs/AGENT_INTEGRATION.md)。

## 客户端下载

登录页右上角与登录后的顶栏都有 **下载客户端** 按钮；未登录、已登录都可在同一个弹层里下载全部平台，无需先创建账号。移动端与 Web 静态包发布在 [Hearth 客户端 Release · clients-0.3.0](https://github.com/smrwang/hearth/releases/tag/clients-0.3.0)。

- Android / HarmonyOS NEXT / Windows / Linux / Web 静态包

## 客户端

| 客户端 | 产物 | 连接方式 | 说明 |
|---|---|---|---|
| Web | 内嵌于服务端 | 打开服务器 URL | 全功能，桌面与手机宽度自适应 |
| Android | [Hearth-Android-0.3.0.apk](https://github.com/smrwang/hearth/releases/download/clients-0.3.0/Hearth-Android-0.3.0.apk) | 扫码 / 手输地址 | minSdk 26 / target 34；内置 SPA；release 变体使用本地 debug 签名 |
| HarmonyOS NEXT | [Hearth-HarmonyOS-0.3.0.hap](https://github.com/smrwang/hearth/releases/download/clients-0.3.0/Hearth-HarmonyOS-0.3.0.hap) | Scan Kit 扫码 / 手输地址 | API 12 兼容目标；内置 SPA；自签测试证书；后台推送未接入 |
| 桌面（Linux） | [Hearth-Linux-0.3.0-amd64.deb](https://github.com/smrwang/hearth/releases/download/clients-0.3.0/Hearth-Linux-0.3.0-amd64.deb) / [可执行文件](https://github.com/smrwang/hearth/releases/download/clients-0.3.0/Hearth-Linux-0.3.0-x86_64) | 手输地址 / 粘贴 `hearth://connect?...` | Tauri 2；WebKitGTK |
| 桌面（Windows） | [Hearth-Windows-0.3.0-x64.exe](https://github.com/smrwang/hearth/releases/download/clients-0.3.0/Hearth-Windows-0.3.0-x64.exe) | 手输地址 / 粘贴 `hearth://connect?...` | Tauri 2；x64 可执行文件（免安装） |

所有外壳识别统一连接串：`hearth://connect?u=<urlencoded server url>`，以及服务器 `/embed/connect` 页面与连接二维码。二维码只用于把手机 App 连接到当前服务器，不携带邀请码；登录页、下载客户端弹窗和管理后台都可获取二维码。外壳向 Web 暴露 `window.hearthShell.notify(title, body, link)` 与 `window.hearthShell.switchServer()`；Web 在页面隐藏时调用它发本地系统通知。

## 验证

构建与测试结果见文末“验证记录”（本仓库所有产物均由本机构建并实际运行验证；受限项如实标注）。

```bash
cd server && go vet ./... && go test ./... && go build ./cmd/hearth
cd web && npm ci && npm run build        # 根路径前端
cd web && VITE_BASE=/hearth/ npm run build  # 子路径前端（可选部署方式）
cd android && ./gradlew assembleDebug
cd desktop && npm run build:linux
# HarmonyOS（需 DevEco command-line-tools SDK）：
cd harmony && hvigorw --mode module -p module=entry@default -p product=default -p buildMode=release assembleHap --no-daemon
```

## 文档

- [产品设计文档 v0.2](Hearth-产品设计文档-v0.2.md)
- [API 契约](docs/API_CONTRACT.md)（单一事实来源，含 WebRTC 信令）
- [部署指南](docs/DEPLOYMENT.md)
- [Agent 接入指南](docs/AGENT_INTEGRATION.md)
- [Cloudflare 域名上线指南](docs/CLOUDFLARE_DOMAIN.md)
- [构建环境记录](docs/ENV.md)

## 已知限制

- **后台推送**：Android 本地通知在应用进程存活时可用；HarmonyOS 仅本地通知（需要 AGC / Push Kit 才能后台推送）。服务端已预留 `/api/v1/push/subscriptions`，推送中继尚未接入。
- **通话**：仅 1:1，无群通话、录屏/屏幕共享、通话记录；无 TURN 时跨对称 NAT 可能失败，需要部署者自备 coturn 并配置 `HEARTH_ICE_SERVERS`。WebRTC 在 Android/HarmonyOS WebView 上取决于系统内核与权限授予；桌面 Linux 取决于 WebKitGTK。
- **消息加密**：传输层由你的 TLS 提供；服务端数据库与附件为明文存储，未做端到端加密。
- **桌面 Windows 包**：本机构建 Linux 版；Windows 版通过 CI 或在 Windows 上构建，本轮未在本机验证 Windows 安装包。
- **鸿蒙真机**：本机可构建并签名 HAP，但没有真机验证扫码/通知/ArkWeb 通话。
- **Agent**：`admin:users` 仅管理员可签发（v1 主要用于用户管理类扩展）；MCP 只实现 tools，不含 resources/prompts。
- **首次向导覆盖范围**：管理员会走站点/邀请/空间/上线四类步骤，普通用户走资料与探索步骤。Agent 账号、独立桌面端和移动外壳内的首次连接仍使用各自的连接页，不参与 Web 向导。
- **移动端运行验收**：Android APK 与 HarmonyOS HAP 均完成构建与签名，但本机没有真机/模拟器运行证据；扫码连接、通知、文件选择与音视频权限需要在设备上复核。
- **前端 UI 为共享 Web 实现**：不是 ArkTS/Compose 原生页面（见"架构"）。

## 许可证

[Apache License 2.0](LICENSE)。Hearth 名称、Logo 与品牌资源为本项目原创；依赖库遵循各自许可（Go 模块、npm 包、AndroidX/Compose、Tauri 等）。

---

### 验证记录

以下结论来自本地/测试环境，不代表任何个人部署实例。

- **权限与成员**：项目 owner/admin/member 权限收紧；普通成员只能领取任务或标记完成；平台管理员可管理任意项目任务；反馈管理保持平台管理员 + 关联项目 owner/admin（Go 测试）。
- **删除与隐藏**：会话隐藏不会删除消息，新消息会自动恢复显示；后台支持新建用户、强制首登改密与软注销；软注销用户在历史消息中显示为“已注销用户”；反馈与论坛删除按作者/管理员权限执行并写审计日志（Go 测试 + 浏览器验证）。
- **公告与发布**：公告支持顶部横幅与按账号记住的关闭状态；版本发布向全体活跃用户写入站内通知；导航入口改名为“消息中心”（Go 测试 + 浏览器验证）。
- **机器人**：普通用户可创建、编辑、删除自己的机器人（每个账号最多 10 个）；管理员可查看全部与任意操作；`/bots` 页面支持搜索、详情抽屉、令牌权限与吊销（Go 测试 + 浏览器验证）。
- **群目录与邀请注册**：群可配置目录可见性、加入方式（open/approval/closed）；支持群目录搜索、直接加入、申请审批与审批通知；带有效邀请码时可不填邮箱/用户名快速注册（Go 测试 + 浏览器验证）。
- **自动化检查**：`go vet ./...`、`go test ./...` 通过（18 个 Go 测试）；`scripts/smoke.sh` 128 PASS / 0 FAIL；`cd web && npm run build` 通过；Android/HarmonyOS 客户端构建通过。
- **浏览器回归**：1440×900 与 390×844 下检查聊天、群目录、消息中心、机器人、管理后台、注册页与强制改密弹窗；无横向溢出，console error 与 pageerror 为 0。
- **脱敏扫描**：当前工作树执行 `git grep -nE '\b([0-9]{1,3}\.){3}[0-9]{1,3}\b|/opt/[a-z]+|/home/[a-z]+|BEGIN [A-Z ]*PRIVATE KEY|hth_[A-Za-z0-9]+'` 结果为 0 行；个人域名、用户名、服务名关键词扫描为 0 行。示例密码仅保留占位符与测试默认值，不包含真实凭据。旧二进制产物已移除，仓库历史重建为单一脱敏提交，旧标签已指向新提交。
- **已知未验收项**：Android/HarmonyOS 真机安装未验证；`mustChangePassword` 的强制改密由前端弹窗阻断，未对所有后端读接口做硬拦截；发布通知分批插入未做超大用户量压测；群目录/审批通知未做高并发压测。

### 验证记录（2026-12-19，第二轮迭代）

- **群功能增强**：全员禁言、成员定时禁言与到期自动恢复、成员搜索、入群欢迎语、精华消息上限 3 条与点击跳转、踢人可禁止再次加入；入群接口对被禁止用户返回 403；成员状态通过 WebSocket `member.updated` 刷新（Go 测试 + API/浏览器验证）。
- **流程图看板**：任务依赖 API 与流程图视图完成；A→B→C→A 成环返回 400 并带环路径，正常两跳依赖保存 200；Mermaid flowchart + ELK 布局在浏览器渲染成功。
- **项目小项**：任务外部链接、项目 Wiki 文档增改删、列表/看板/流程图三视图、任务总数/已完成/进行中/逾期统计卡完成。
- **反馈体验**：管理员可配置反馈模板，提交页按模板渲染输入项并写入正文；列表支持标题/正文搜索；提交人 24 小时内可编辑，他人 403；提交人自动订阅，评论/状态变更给订阅者落站内通知（Go 测试 + 浏览器验证）。
- **管理与性能**：管理概览新增待审核注册、近 7 天反馈、未读公告卡片，待审核注册可跳转；SQLite 备份端点仅管理员可用并返回 SQLite 文件；移除会话列表轮询；图片附件生成 ≤800px WebP 缩略图，消息气泡内附件 chip 使用浅底深字，输入框不变。
- **可达性**：空群目录按权限展示“创建第一个群”或联系管理员提示；无会话页提供私聊/建群入口；群面板默认展示加入方式、目录可见性与全员禁言；群头部增加“群设置”文字；新建群后自动打开群设置；普通用户首登提示权限范围。
- **自动化检查**：`go vet ./...`、`go test ./...` 通过（22 个 Go 测试）；`scripts/smoke.sh` 128 PASS / 0 FAIL；`cd web && npm run build` 通过；Android/HarmonyOS 0.2.8 构建通过。
- **浏览器回归**：1440×900 下检查项目流程图/列表/文档、群面板默认设置、反馈模板、管理仪表盘；390×844 下检查项目页与导航，无横向溢出、console error 与 pageerror 为 0。
- **脱敏自查**：新提交只包含通用示例与测试数据，未新增个人域名、IP、账号、路径或密钥；按既有扫描正则复查结果 0 行（示例占位与测试默认密码除外）。

### 验证记录（2026-12-19，体验与安全）

- **会话退出体验**：访问已解散/不存在的会话时显示“会话已不存在”友好页和“返回消息列表”按钮；群解散广播 `group.deleted`、成员移除向目标用户广播 `member.removed`，前端收到后自动退出当前会话界面。
- **深色模式**：新增 `[data-theme='dark']` 变量集，设置页提供跟随系统/浅色/深色切换并通过 localStorage 持久化；启动前同步主题避免首屏闪白，切换时同步更新 `meta[name="theme-color"]`（浅色 `#F6F3F0` / 深色 `#171312`）；组件样式的硬编码色值已迁移为 CSS 变量。
- **登录限流**：login、email-code、password reset 在原有 IP 限流之外增加 IP+账号/邮箱维度令牌桶（5 次/5 分钟），超限返回 429 和 `Retry-After`。
- **安全响应头**：全局返回 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin`，并移除 `Server` 指纹响应头。
- **自动化检查**：`go vet ./...`、`go test ./...` 通过（24 个 Go 测试）；`cd web && npm run build` 通过；浏览器验证深色/浅色切换、持久化、theme-color、404 友好页与默认主题渲染。

### 验证记录（2026-12-23，邀请码与注销账号）

- **邀请码**：管理员删除邀请码改为真正删除数据库记录；列表读取时自动清理已过期邀请码，不再残留“已失效”条目；修复邀请码创建人信息查询在列表遍历时占用数据库连接导致卡住的问题。
- **注销账号**：软注销账号不再出现在管理员用户列表、用户搜索、群成员和项目成员列表中；账号注销后仍保留历史消息、反馈和帖子，历史内容继续以匿名方式显示。
- **自动化检查**：`go test ./...` 通过（26 个 Go 测试）；`cd web && npm run build` 通过。

### 验证记录（2026-12-23，连接二维码与账号注销）

- **连接二维码**：二维码内容改为纯连接串 `hearth://connect?u=<server>`，不再生成或携带邀请码；移除嵌入邀请码开关、自动邀请码接口字段与后台开关。
- **普通用户入口**：登录/注册等认证页和下载客户端弹窗均展示连接二维码，普通用户无需进入管理后台即可扫码连接；管理后台保留连接二维码与刷新、复制连接链接。
- **账号注销**：已注销账号从管理员用户列表、用户搜索、群成员和项目成员列表隐藏；历史内容仍保留并匿名显示。
- **邀请码**：过期邀请码在列表读取时自动删除；管理员删除邀请码改为硬删除，并修复邀请码创建人信息查询导致的数据库连接阻塞。
- **自动化检查**：`go test ./...` 通过（27 个 Go 测试）；`cd web && npm run build` 通过。

### 验证记录（2026-12-23，机器人账号删除）

- **机器人删除**：删除机器人时将其对应账号标记为注销，并清理 `agent_profiles`、`agent_tokens`、access/refresh token；不再只把账号设为禁用。
- **管理员权限**：管理员可以在用户管理中删除机器人账号；后台删除接口允许 `kind=agent`，机器人账号随后从用户列表、搜索、群成员和项目成员中隐藏。
- **自动化检查**：`go test ./...` 通过（28 个 Go 测试）；`cd web && npm run build` 通过。

### 验证记录（2026-12-23，0.3.0 客户端与移动端布局）

- **移动端导航**：底部导航收敛为消息 / 反馈 / 通知 / 更多四项（标题“通知”），更多抽屉移除消息、反馈、通知等重复入口和重复的设置入口；当前页面所属分组通过“更多”高亮。
- **竖屏布局**：底部导航预留安全区高度，内容区底部留白同步适配；反馈搜索框在手机竖屏独占一行，筛选控件换行排列；390×844 下检查聊天、反馈、项目、通知、群目录、管理后台、机器人、设置、关于页，无横向溢出、无 console/page error。
- **客户端版本**：Android 版本号 11 / 0.3.0，HarmonyOS 版本号 2000009 / 0.3.0，桌面端 0.3.0；下载面板与 README 链接更新到 `clients-0.3.0`。
- **构建验证**：`go vet ./...`、`go test ./...` 通过（28 个 Go 测试）；`cd web && npm run build` 通过；Android/HarmonyOS 0.3.0 构建通过；Linux 桌面 0.3.0 `.deb` 与可执行文件构建通过；Windows x64 0.3.0 可执行文件由 Desktop builds workflow 构建通过。
