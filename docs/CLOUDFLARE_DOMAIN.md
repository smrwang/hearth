# 用自己的 Cloudflare 域名上线 Hearth

目标：让用户通过 `https://hearth.example.com/` 访问 Hearth，而不是 `http://IP:8080/hearth/`。推荐 **Cloudflare Tunnel**：不需要在服务器上开放 443 或新的入站端口，也不用自己给源站申请和续期证书；域名接入后，WebSocket、桌面客户端、扫码连接和 WebRTC 所需的 HTTPS 安全上下文一起就绪。

> 这是上线部署指南，不会修改任何现有实例。示例中的 `hearth.example.com`、`SERVER`、`/path/to/Hearth` 都要替换成你的真实值。命令按本项目当前的 systemd + `/srv/hearth` 部署给出，其他部署方式按实际路径调整。

## 0. 为什么推荐 Cloudflare Tunnel

| 路线 | 做法 | 适用情况 |
|---|---|---|
| **Cloudflare Tunnel（推荐）** | 服务器运行 `cloudflared`，主动连到 Cloudflare；Cloudflare 把 `hearth.example.com` 转给本机 `http://localhost:18080` | 不想向公网暴露源站端口 |
| A 记录 + 源站 HTTPS | DNS A 记录指向服务器，Cloudflare 代理回源到 443/8443；源站部署证书，SSL/TLS 用 Full (strict) | 你能开放 443 或 8443，并愿意维护源站证书 |
| 保留 `/hearth/` 子路径 | Tunnel 指向现有 nginx，让 nginx 继续去前缀 | 临时兼容旧地址；长期仍推荐根路径 |

下面走第一条路线，并切换到根路径。Tunnel 支持在 Cloudflare 后台用 token 管理连接器；下文采用这种方式。

## 1. 把域名交给 Cloudflare

- 域名已经在 Cloudflare 托管（包括在 Cloudflare Registrar 购买）：直接进入第 2 步。
- 域名在其他注册商：Cloudflare Dashboard → **Add a domain / 添加域** → 输入根域名 → 选 Free → 按提示把注册商处的两条 **nameserver** 改成 Cloudflare 给出的地址，等待 Cloudflare 状态变为 **Active**。NS 生效可能需要几分钟到几小时。
- 后续准备使用独立子域名，例如 `hearth.example.com`，避免和其他站点共用地址。

## 2. 创建 Tunnel 并发布主机名

1. Cloudflare Dashboard → **Networking → Tunnels**（部分账号显示为 **Zero Trust → Networks → Tunnels**）→ **Create a tunnel**。
2. 类型选 **Cloudflared**，名称填 `hearth`，创建。
3. 在页面选择服务器的操作系统，复制并执行它给出的安装 / 连接命令（会带上一次性 token）。token 不要提交到仓库，也不要放进公开截图。

   Debian/Ubuntu 的安装方式示意（**以 Dashboard 给出的命令为准**）：

   ```bash
   curl -L --output /tmp/cloudflared.deb \
     https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64.deb
   sudo dpkg -i /tmp/cloudflared.deb
   sudo cloudflared service install <TUNNEL_TOKEN>
   sudo systemctl status cloudflared
   ```
4. 等待 Tunnel 状态变成 **Healthy**。
5. 进入该 Tunnel 的 **Routes / 路由** → **Add route / Add a published application**：
   - Subdomain：`hearth`（或自定义）
   - Domain：选择你的域名
   - Service URL：`http://localhost:18080`
6. 保存后 Cloudflare 会自动创建对应的代理 DNS 记录（通常是 CNAME 指向 `<tunnel-id>.cfargotunnel.com`）。

**注意**：`18080` 是Hearth 的本地监听端口，Tunnel 里的 Service URL 请保留 `http://localhost:18080`，不要填旧的 `:8080/hearth/`。Tunnel 的路径匹配不会去除或重写路径前缀。

Cloudflare 官方：[Create a tunnel (dashboard)](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)。

## 3. 切换 Hearth 到根路径并更新 HEARTH_URL

切换到独立根域名时：前端按 `VITE_BASE=/` 构建，并在 `HEARTH_URL` 填新的 HTTPS 地址。更换主机名后必须重新构建**根路径**二进制并更新 `HEARTH_URL`，否则页面资源、嵌入二维码和 MCP 地址仍会带旧子路径。

在**有源码的构建机**执行：

```bash
cd /path/to/Hearth
./scripts/build.sh                 # 默认 VITE_BASE=/

# 上传二进制到服务器；按实际路径/端口替换
scp server/bin/hearth root@SERVER:/srv/hearth/hearth.new
```

登录服务器后执行（以下命令不要同时复制到最后一行之外的位置；先确认 `HEARTH_URL` 行存在）：

```bash
sudo systemctl stop hearth
sudo tar -czf /var/backups/hearth-data-$(date +%F-%H%M).tgz -C /srv/hearth/data .
sudo install -m 0755 /srv/hearth/hearth.new /srv/hearth/hearth
sudo cp /srv/hearth/hearth.env /srv/hearth/hearth.env.bak
sudo sed -i 's#^HEARTH_URL=.*#HEARTH_URL=https://hearth.example.com#' /srv/hearth/hearth.env
sudo systemctl start hearth
curl -fsS https://hearth.example.com/api/v1/healthz
```

预期最后一行返回 `{"status":"ok"}`。然后打开 `https://hearth.example.com/` 登录。

- 切换根路径二进制后，旧的 `http://IP:8080/hearth/` 可能不再匹配新的资源前缀；请提前通知正在使用旧地址的人切换。
- 如果暂时一定要保留 `/hearth/`：让 Tunnel 继续指向现有 nginx 入口 `http://localhost:8080`，并把 `HEARTH_URL` 改为 `https://hearth.example.com/hearth`；但 Tunnel 直接指向 `18080` 时不会去前缀，这条路线不适合直接照搬。
- `HEARTH_URL` 是生成附件链接、嵌入连接页、二维码与 MCP 地址的基准，修改后旧二维码要重新生成。

## 4. 在 Cloudflare 检查这些设置

- **WebSockets**：Cloudflare 默认支持代理 WebSocket；确认 Network 页的 WebSockets 处于开启状态。Hearth 的实时消息、未读数与 WebRTC 信令都走 `/api/v1/ws`。
- **SSL/TLS**：保持 **Automatic SSL/TLS** 或 **Full (strict)** 即可。Tunnel 到本机是 `http://localhost:18080`；区域 SSL 模式不会改变 Tunnel 的本地协议，**不要**为了本地 HTTP 把它切到 Flexible。详见 [Troubleshoot HTTPS origins with Cloudflare Tunnel](https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/)。
- **上传体积**：Hearth 单个附件上限 50MB，Cloudflare 免费版单个请求上限 100MB，足够当前配置。若出现 413，先看 [Cloudflare 413 文档](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/)。
- **Bot/WAF**：正常登录与 WebSocket 通常不需要关闭安全功能；如果启用登录速率限制或机器人挑战，确保对 `/api/v1/` 和 `/mcp` 的 API 请求按需放行，避免 Agent 客户端被浏览器挑战页拦截。
- 不需要把 18080、8080 暴露到公网；只需要服务器能访问 Cloudflare 的出站网络。

## 5. 验证清单

1. HTTPS 地址可打开，证书正常；登录后刷新页面仍保持登录。
2. 顶栏显示“实时在线”；两个浏览器互相发消息能立即收到。
3. 上传一个几 MB 的附件，不发生 413 或断连。
4. 管理后台 → 嵌入连接页 / 二维码指向新域名；重新生成旧二维码。
5. `/api/openapi.yaml`、`/mcp` 的示例地址变成新域名；Agent 配置里的 URL 相应更新。
6. 桌面客户端使用 HTTPS 地址连接（按设计它不接受远程 `http://`）。
7. 测试 1:1 语音/视频通话；跨 NAT 失败时继续看下一节。

## 6. WebRTC 与 TURN

HTTPS 是浏览器调用 `getUserMedia` 的前提，但不能替代 TURN。Cloudflare 的普通 HTTP 代理不会代理 TURN 的 TCP/UDP 流量。部署 coturn 时：

- 给 TURN 单独准备一个 **DNS-only** 主机名，例如 `turn.example.com`，解析到服务器公网 IP。
- 开放 TURN/TLS 的 5349 TCP（或在合规网络策略允许时使用 3478 UDP/TCP），并注意当前共享服务器是否允许这些入站端口。
- 在服务器 `/srv/hearth/hearth.env` 设置 `HEARTH_ICE_SERVERS`，例如：

```bash
HEARTH_ICE_SERVERS=[{"urls":["stun:stun.cloudflare.com:3478"]},{"urls":["turns:turn.example.com:5349?transport=tcp"],"username":"hearth","credential":"CHANGE_ME"}]
```

- 重启 Hearth 后用两台不同网络的设备通话验证。

## 7. 回滚

```bash
sudo systemctl stop hearth
sudo install -m 0755 /srv/hearth/hearth.prev /srv/hearth/hearth   # 若没有 .prev，使用备份或重新安装子路径构建
sudo cp /srv/hearth/hearth.env.bak /srv/hearth/hearth.env
sudo systemctl start hearth
```

回滚前先备份 `/srv/hearth/data/`。若 DNS/Tunnel 已经接管流量，也要在 Cloudflare 侧调整对应主机名记录。

