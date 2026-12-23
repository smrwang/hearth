import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { appUrl } from '../lib/api';
import { useInstance } from '../lib/useInstance';
import { copyToClipboard } from '../lib/clipboard';
import { toast } from '../lib/toast';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { ErrorState, LoadingState } from '../components/States';

function CodeBlock({ label, children }: { label: string; children: string }) {
  async function copy() {
    const ok = await copyToClipboard(children);
    toast(ok ? '命令已复制' : '复制失败，请手动选择。', ok ? 'success' : 'error');
  }
  return (
    <div className="guide-code">
      <div className="guide-code-bar">
        <span>{label}</span>
        <Button variant="ghost" size="sm" icon={<Icon name="copy" size={14} />} onClick={() => void copy()}>
          复制
        </Button>
      </div>
      <pre>
        <code>{children}</code>
      </pre>
    </div>
  );
}

function GuideSection({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="panel guide-step">
      <div className="guide-step-head">
        <span className="guide-step-number">{number}</span>
        <h2>{title}</h2>
      </div>
      <div className="guide-step-body">{children}</div>
    </section>
  );
}

const CLOUDFLARE_TUNNEL_DOC = 'https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/';
const CLOUDFLARE_WEBSOCKET_DOC = 'https://developers.cloudflare.com/network/websockets/';
const CLOUDFLARE_413_DOC = 'https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/';
const CLOUDFLARE_HTTPS_DOC = 'https://developers.cloudflare.com/tunnel/troubleshooting/https-origins/';

export function GuidePage() {
  const [showAlternative, setShowAlternative] = useState(false);
  const instanceQuery = useInstance();
  const currentUrl = instanceQuery.data?.url || appUrl('');
  const isHttps = currentUrl.startsWith('https://');

  return (
    <div className="page guide-page">
      <Link to="/admin" className="back-link">
        <Icon name="chevron-left" size={15} />
        返回管理后台
      </Link>

      <div className="guide-hero">
        <span className="onboarding-kicker">OWN YOUR ADDRESS</span>
        <h1>把自己的域名接到 Hearth</h1>
        <p>
          用 Cloudflare 托管一个域名，再通过 Cloudflare Tunnel 把它接到本机 Hearth。
          这样浏览器、桌面客户端与移动端都会走 HTTPS，实时连接、扫码连接以及语音视频所需的 HTTPS 安全上下文也会具备。
        </p>
        <div className="guide-hero-meta">
          <span className="guide-hero-chip">
            <Icon name="globe" size={14} />
            推荐：Cloudflare Tunnel
          </span>
          <span className="guide-hero-chip">
            <Icon name="shield" size={14} />
            无需开放新的入站端口
          </span>
          <span className="guide-hero-chip">
            <Icon name="clock" size={14} />
            首次配置约 15 分钟
          </span>
        </div>
      </div>

      {instanceQuery.isLoading ? (
        <LoadingState compact label="正在读取当前实例地址…" />
      ) : instanceQuery.isError ? (
        <ErrorState error={instanceQuery.error} compact onRetry={() => void instanceQuery.refetch()} />
      ) : !isHttps ? (
        <div className="guide-warning">
          <Icon name="alert" size={18} />
          <div>
            <strong>当前实例地址还是 HTTP：{currentUrl}</strong>
            <p>
              这适合临时演示。WebRTC 通话需要 HTTPS，桌面客户端按设计也不接受远程 HTTP 地址；
              下面把域名接通后，这些问题会一起解决。
            </p>
          </div>
        </div>
      ) : (
        <div className="guide-success">
          <Icon name="circle-check" size={18} />
          <span>当前已经通过 HTTPS 访问：{currentUrl}</span>
        </div>
      )}

      <div className="guide-route-note">
        <Icon name="info" size={17} />
        <span>
          这条路线假设你的 <strong>Hearth 监听在 localhost:18080</strong>、由 systemd 管理，
          并且服务器可以主动访问互联网。如果你用的是 Docker 或不同端口，只需替换对应命令。
        </span>
      </div>

      <GuideSection number="01" title="把域名交给 Cloudflare 管理">
        <ol className="guide-list">
          <li>
            登录 Cloudflare Dashboard。如果域名已经托管在 Cloudflare，直接跳到下一步；
            否则点击 <strong>Add a domain / 添加域</strong>，输入你的域名，选择 Free 方案。
          </li>
          <li>
            Cloudflare 会给出两条 nameserver（形如 <code>xxx.ns.cloudflare.com</code>）。
            到域名注册商处把域名的名称服务器替换成这两条，等待 Cloudflare 将状态显示为 <strong>Active</strong>。
          </li>
          <li>
            准备一个子域名，例如 <code>hearth.example.com</code>。
            建议使用独立子域名，不要和官网或其他服务共用同一个地址。
          </li>
        </ol>
        <p className="guide-tip">
          域名在 Cloudflare Registrar 购买时通常已经是托管状态。其他注册商修改 NS 后可能需要几分钟到几小时生效。
        </p>
      </GuideSection>

      <GuideSection number="02" title="创建 Tunnel 并发布 Hearth">
        <ol className="guide-list">
          <li>
            在 Cloudflare Dashboard 进入 <strong>Networking → Tunnels</strong>
            （部分账号位于 <strong>Zero Trust → Networks → Tunnels</strong>），选择 <strong>Create a tunnel</strong>，
            类型选 <strong>Cloudflared</strong>，起一个名字，例如 <code>hearth</code>。
          </li>
          <li>
            在创建页面选择你的服务器系统，按页面给出的命令安装 <code>cloudflared</code> 并把它作为服务运行。
            页面中的 token 只使用一次，不要写进仓库或截图分享。
          </li>
          <li>
            等待连接器状态变成 <strong>Healthy</strong>。回到该 Tunnel 的 <strong>Routes / 路由</strong> 页面，
            添加一条 <strong>Published application / 公共主机名</strong>：
            <ul className="guide-sublist">
              <li>子域名：<code>hearth</code>（或你想要的名称）</li>
              <li>域名：选择你刚才托管到 Cloudflare 的域名</li>
              <li>Service URL：<code>http://localhost:18080</code></li>
            </ul>
            保存后，Cloudflare 会自动创建对应的代理 DNS 记录。
          </li>
        </ol>
        <p className="guide-tip">
          这里请填写<strong>本机回环地址</strong>，不是旧演示地址里的 <code>:8080/hearth/</code>。
          Tunnel 的路径路由不会帮你去掉或改写 <code>/hearth</code> 前缀，因此下一步会把 Hearth 切到根路径。
        </p>
        <div className="guide-link-row">
          <a href={CLOUDFLARE_TUNNEL_DOC} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} />
            Cloudflare 官方：Create a tunnel
          </a>
        </div>
      </GuideSection>

      <GuideSection number="03" title="把 Hearth 切到根路径并更新 HEARTH_URL">
        <p>
          Hearth 的前端在构建时决定资源前缀。要使用 <code>https://hearth.example.com/</code> 这样的根地址，
          请用默认的根路径重新构建一次，而不是继续使用演示环境里的 <code>/hearth/</code> 子路径构建。
        </p>
        <CodeBlock label="在构建机（有源码的目录）执行">{`cd /path/to/Hearth
./scripts/build.sh

# 把新的二进制上传到服务器，路径按你的实际部署调整
scp server/bin/hearth root@SERVER:/srv/hearth/hearth.new`}</CodeBlock>
        <CodeBlock label="在服务器执行（systemd 部署示例）">{`sudo systemctl stop hearth
sudo tar -czf /var/backups/hearth-data-$(date +%F-%H%M).tgz -C /srv/hearth/data .   # 先备份数据库与附件
sudo install -m 0755 /srv/hearth/hearth.new /srv/hearth/hearth
sudo cp /srv/hearth/hearth.env /srv/hearth/hearth.env.bak
sudo sed -i 's#^HEARTH_URL=.*#HEARTH_URL=https://hearth.example.com#' /srv/hearth/hearth.env
sudo systemctl start hearth
curl -fsS https://hearth.example.com/api/v1/healthz`}</CodeBlock>
        <p className="guide-tip">
          把示例域名 <code>hearth.example.com</code> 换成你的真实域名。切到根路径构建后，旧的
          <code>:8080/hearth/</code> 入口可能不再匹配新的资源前缀；请提前告知正在使用旧地址的成员切换。
          如果你确实需要保留子路径，请复用现有 nginx 做前缀转发，并把 <code>HEARTH_URL</code> 改为
          <code>https://hearth.example.com/hearth</code>；Tunnel 本身不会改写或去除路径前缀。
        </p>
      </GuideSection>

      <GuideSection number="04" title="检查 HTTPS、实时连接和上传">
        <p>打开新地址并登录，确认以下四项。Cloudflare 免费版的单请求上传上限是 100MB，Hearth 的附件上限是 50MB，足够覆盖当前配置。</p>
        <div className="guide-check-grid">
          <div className="guide-check-card">
            <strong>首页与登录</strong>
            <p>地址栏显示 HTTPS 且证书正常；登录后刷新页面仍保持登录。</p>
          </div>
          <div className="guide-check-card">
            <strong>实时连接</strong>
            <p>顶部状态显示“实时在线”；从另一个浏览器发消息能立即收到。</p>
          </div>
          <div className="guide-check-card">
            <strong>上传附件</strong>
            <p>发送一个几 MB 的文件，确认不会出现 413 或连接中断。</p>
          </div>
          <div className="guide-check-card">
            <strong>二维码与 Agent</strong>
            <p>在登录页或下载客户端弹窗扫码确认能连接当前服务器；MCP 地址应变为 <code>https://域名/mcp</code>。</p>
          </div>
        </div>
        <p className="guide-tip">
          Cloudflare 默认支持 WebSocket；如果实时状态一直离线，请在 Cloudflare 的 <strong>Network</strong> 页确认 WebSockets 已开启。
          SSL/TLS 加密模式保持 Automatic 或 Full (strict) 即可；Tunnel 到本机服务是 <code>http://localhost:18080</code>，
          不需要为了本地 HTTP 把模式改成 Flexible。
        </p>
        <div className="guide-link-row">
          <a href={CLOUDFLARE_WEBSOCKET_DOC} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} />
            Cloudflare 官方：WebSockets
          </a>
          <a href={CLOUDFLARE_HTTPS_DOC} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} />
            Cloudflare 官方：HTTPS origins
          </a>
          <a href={CLOUDFLARE_413_DOC} target="_blank" rel="noreferrer">
            <Icon name="external" size={14} />
            Cloudflare 官方：413 上传限制
          </a>
        </div>
      </GuideSection>

      <GuideSection number="05" title="语音与视频：TURN 要单独准备">
        <p>
          HTTPS 只是第一半。跨 NAT 的 WebRTC 通话还需要 TURN 中继。Cloudflare 的普通代理不会代理 TURN 流量，
          因此给 TURN 单独准备一个 DNS-only 主机名（例如 <code>turn.example.com</code>），解析到服务器公网 IP。
        </p>
        <ol className="guide-list">
          <li>在服务器安装 coturn，并为 <code>turn.example.com</code> 配置 TLS 证书；至少开放 TURN/TLS 的 5349 TCP。</li>
          <li>
            设置 <code>HEARTH_ICE_SERVERS</code>，例如：
            <pre className="guide-inline-code">
              <code>{`[{"urls":["stun:stun.cloudflare.com:3478"]},{"urls":["turns:turn.example.com:5349?transport=tcp"],"username":"hearth","credential":"CHANGE_ME"}]`}</code>
            </pre>
            然后重启 Hearth。
          </li>
          <li>用两台处于不同网络的设备测试 1:1 语音或视频通话。</li>
        </ol>
        <p className="guide-tip">
          服务器只开放单个反代端口时，TURN 端口还需要额外放行；在此之前，通话功能在公网环境下可能无法完成连接。
        </p>
      </GuideSection>

      <GuideSection number="06" title="备选：不用 Tunnel，走 A 记录回源">
        <p>
          如果你更希望 Cloudflare 直接回源，可以把 DNS 的 A 记录指向服务器公网 IP 并开启代理，
          但源站必须提供 Cloudflare 能访问的 HTTPS 端口（例如 8443），并配置 Cloudflare Origin Certificate 或受信任的证书。
        </p>
        <Button variant="ghost" size="sm" onClick={() => setShowAlternative((value) => !value)}>
          {showAlternative ? '收起备选说明' : '展开备选说明'}
        </Button>
        {showAlternative && (
          <div className="guide-alternative">
            <ul className="guide-list">
              <li>Nginx 增加一个监听 8443 的 HTTPS server，使用 Cloudflare Origin Certificate；防火墙只放行 Cloudflare 到该端口的流量更安全。</li>
              <li>Cloudflare DNS 添加代理的 A 记录，SSL/TLS 模式选 Full (strict)。</li>
              <li>确认当前主机能从公网访问 8443；如果只能开放 8080，继续使用 Tunnel 路线。</li>
              <li>不要用 Flexible 模式去绕过源站证书问题；它会让浏览器与源站之间的连接失去 HTTPS 保护。</li>
            </ul>
          </div>
        )}
      </GuideSection>

      <GuideSection number="07" title="回到 Hearth 检查最后一步">
        <p>
          域名接通后，打开登录页或下载客户端弹窗，确认二维码和连接信息都指向新域名；旧二维码里写死的还是旧地址。
        </p>
        <div className="guide-link-row">
          <Link to="/admin">打开管理后台</Link>
          <Link to="/bots">配置机器人接入</Link>
        </div>
      </GuideSection>

      <p className="guide-footnote">
        本页按当前仓库的部署方式整理，并在 Cloudflare 官方文档基础上做了简化。域名注册商、托管方案或防火墙不同，命令路径需要相应调整。
      </p>
    </div>
  );
}
