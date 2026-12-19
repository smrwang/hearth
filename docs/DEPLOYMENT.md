# Hearth 部署指南

Hearth 是单二进制：Go 服务端内嵌 Web 前端、SQLite 数据库（WAL）与本地文件存储。默认只需要一个进程 + 一个反向代理。推荐资源 ≥1 vCPU / 1 GB 内存 / 1 GB 磁盘（不含附件）。一般部署在 1 vCPU 以上的小规格服务器即可。

## 1. 从源码构建

要求：Go 1.27+（见 `server/go.mod`）、Node 20+（本项目用 Node 22 验证）。

```bash
./scripts/build.sh
# 产物：server/bin/hearth（已内嵌 web/dist）
```

Docker 方式：

```bash
HEARTH_ADMIN_PASSWORD='一个长密码' docker compose -f deploy/docker-compose.yml up --build -d
# 数据默认落在 ./deploy/data（改 volumes 即可）
```

## 2. 配置

环境变量（`deploy/hearth.env.example` 是模板）：

| 变量 | 默认 | 说明 |
|---|---|---|
| `HEARTH_ADDR` | `:8080` | 监听地址；生产反代时建议 `localhost:18080` |
| `HEARTH_DB` | `./hearth.db` | SQLite 路径（WAL 会自动开启） |
| `HEARTH_DATA` | `./data` | 附件根目录（服务会在其下创建 `attachments/`） |
| `HEARTH_URL` | 由请求推断 | 对外绝对 URL，用于附件链接、嵌入二维码、snippet 等；**反向代理/HTTPS 后必须显式设置**（例：`https://hearth.example.com`） |
| `HEARTH_ADMIN_USER` / `HEARTH_ADMIN_PASSWORD` | `admin` / `admin12345` | 首次启动创建管理员；**上线必须改**。已存在则不会覆盖 |
| `HEARTH_ICE_SERVERS` | 公共 STUN | WebRTC ICE JSON 数组，例：`[{"urls":["stun:stun.example.com:3478"]},{"urls":["turns:turn.example.com:5349?transport=tcp"],"username":"u","credential":"p"}]` |
| `HEARTH_VERSION` | `0.1.0` | 展示版本号 |
| `HEARTH_SMTP_HOST` | 空 | SMTP 主机。与 USER/PASSWORD 同时配置后启用邮箱验证和找回密码；仅填一部分会启动报错 |
| `HEARTH_SMTP_PORT` | `465` | SMTP 端口 |
| `HEARTH_SMTP_USER` / `HEARTH_SMTP_PASSWORD` | 空 | SMTP 登录账号和密码/授权码；163 邮箱使用“SMTP 授权码”，不要填网页登录密码 |
| `HEARTH_SMTP_FROM` | 等于 USER | 发件地址；必须能被 SMTP 服务接受 |
| `HEARTH_SMTP_TLS` | 465→`ssl`，其它→`starttls` | `ssl` 为隐式 TLS（常用 465）；`starttls` 为 STARTTLS（常用 587/25） |

首次启动会自动建库、建表、写默认站点设置。备份只需复制 `hearth.db*`（SQLite 在线备份用 `sqlite3 hearth.db ".backup backup.db"`）与上传目录。

首次启动时环境变量中的 SMTP 配置会导入数据库，之后以管理后台「邮箱验证与发信」中的配置为准。`GET /api/v1/instance` 的 `emailEnabled` 表示发信是否就绪，`emailRequired` 表示是否强制注册邮箱验证：管理员可分别关闭邮箱验证（邮箱可选）或保持开启；开启前必须有可用的 SMTP 配置。验证码 10 分钟有效、60 秒冷却、同一邮箱每小时最多 5 次，注册和重置的验证码不能混用；重置成功后该账号全部会话失效。后台保存的发信授权码/密码只写入数据库、不在接口中回显，请按敏感文件保护数据库备份；不要提交到 Git。

## 3. systemd + nginx（推荐）

```bash
# 1) 用户与目录
useradd -r -s /usr/sbin/nologin hearth || true
mkdir -p /srv/hearth/data
# 子路径部署先执行：VITE_BASE=/hearth/ ./scripts/build.sh；根路径执行：./scripts/build.sh
install -m 0755 server/bin/hearth /srv/hearth/hearth
install -m 0644 deploy/hearth.env.example /srv/hearth/hearth.env   # 改成真实的密码、URL
chown -R hearth:hearth /srv/hearth
chown root:root /srv/hearth/hearth.env && chmod 600 /srv/hearth/hearth.env

# 2) systemd
install -m 0644 deploy/hearth.service /etc/systemd/system/hearth.service
systemctl daemon-reload && systemctl enable --now hearth
curl -s http://localhost:18080/api/v1/healthz

# 3) nginx（把 server_name 换成你的域名 / IP）
install -m 0644 deploy/nginx-hearth.conf /etc/nginx/sites-enabled/hearth.conf
nginx -t && systemctl reload nginx
```

`deploy/nginx-hearth.conf` 已包含：`client_max_body_size 60m`（附件上限 50MB + multipart 余量）、WebSocket 升级头、SSE/大超时、无缓冲转发。WebSocket 代理不能省略 `Upgrade`/`Connection`/`proxy_http_version 1.1`，否则实时消息与通话信令不可用。

HTTPS：在 nginx 上加证书（certbot / 你的云厂商证书），把 `HEARTH_URL` 改成 `https://...`，然后 `systemctl restart hearth`。`HEARTH_URL` 变了以后，嵌入二维码里的地址会跟着变，旧二维码需重新生成。

使用 Cloudflare 托管域名时，推荐直接走 **Cloudflare Tunnel**，并按 [Cloudflare 域名上线指南](CLOUDFLARE_DOMAIN.md) 从 `/hearth/` 子路径切换到根路径；这也会让桌面客户端（要求 HTTPS 或本机 HTTP）与 WebRTC 通话所需的 HTTPS 上下文就绪。

## 4. 音视频（TURN）

浏览器默认只配了公共 STUN（`stun:stun.l.google.com:19302`、`stun:stun.cloudflare.com:3478`）。同一 NAT 后/对称 NAT 环境需要自有 TURN。推荐 coturn，**仅开放 TURN/TLS 5349 或 443 TCP**，不要暴露 3478 明文到公网：

```
# /etc/turnserver.conf 关键项示例（配合 certbot 的 fullchain.pem/privkey.pem）
listening-port=5349
tls-listening-port=5349
fingerprint
lt-cred-mech
realm=hearth.example.com
user=hearth:CHANGE_ME
cert=/etc/letsencrypt/live/hearth.example.com/fullchain.pem
pkey=/etc/letsencrypt/live/hearth.example.com/privkey.pem
no-cli
no-tlsv1
no-tlsv1_1
```

然后设置 `HEARTH_ICE_SERVERS` 并重启。本仓库不内置 TURN 进程：媒体走 WebRTC 点对点/标准 TURN，不经过 Go 服务端。

## 5. 反向代理注意事项

- 必须支持 WebSocket（`/api/v1/ws`）——实时消息、未读、WebRTC 信令都走它。
- `<iframe src=".../embed/connect">` 是否允许被第三方站点嵌入由管理后台的"嵌入允许来源"设置控制（默认 `*`）。
- 若放在子路径（如 `/hearth/`）下，用 `VITE_BASE=/hearth/ ./scripts/build.sh` 构建内嵌该前缀的二进制，`HEARTH_URL` 带上子路径，并在反代处去掉前缀（默认根路径部署不需要这一层）。改回根路径时需要重新构建前端和后端二进制。
- 附件上限 50MB：`client_max_body_size` 至少 60m，后端也有同样的限制。

## 6. 多端发布

- Web：随服务端一起发布（`/`）。
- Android/HarmonyOS：安装包分别在 `android/dist/` 与 `harmony/dist/`，首次打开扫码/输入服务器地址。
- 桌面：Linux 产物在 `desktop/dist/`；Windows 在 Windows 或 GitHub Actions 上构建（见 [`desktop/README.md`](../desktop/README.md)）。客户端都是"空壳 + 加载目标服务器 Web"的混合架构。
- 版本管理与下载链接：管理员可在后台"公告/版本"里发布，Web 社区页展示；客户端内新版本更新暂未内置自动更新。

## 7. 升级与回滚

```bash
# 升级（保留数据）
install -m 0755 新的/hearth /srv/hearth/hearth.new && mv /srv/hearth/hearth.new /srv/hearth/hearth
systemctl restart hearth
# 回滚
mv /srv/hearth/hearth /srv/hearth/hearth.bad && cp /srv/hearth/hearth.prev /srv/hearth/hearth
systemctl restart hearth
```

SQLite 自动迁移是向后兼容的；`hearth.db` 与 `data/` 是唯一有状态的部分。升级前用 `.backup` 留一份。

## 8. 安全清单

- 改掉默认管理员密码；不要开放默认注册模式给公网陌生人（用 `invite`/`approval`/`closed`）。
- 上 TLS；限制反代上传体积与连接数；只暴露 nginx 的 443。
- Agent 令牌按最小权限、定期轮换；`settings:*` 只在需要时签发；在“令牌”页可随时撤销。
- 日志不记录密码/令牌/消息正文（默认审计只记录管理操作与目标）。
- 管理员不能通过任何接口读取用户私聊。
