# Hearth Desktop

Hearth 的 Tauri 2 桌面壳（`hearth-desktop`）。它不自带社区 UI：首次使用时连接到任意自托管 Hearth 服务器，主窗口直接加载服务器自己的 Web SPA，并通过一个范围受限的注入桥提供系统通知和“切换服务器”。

## 功能

- **首次启动 / 未配置服务器**：打开本地连接页，而不是加载外部网页。
  - 输入 Hearth 服务器地址；`https://` 任意主机，`http://` 仅允许 `localhost`、`*.localhost` 和回环 IP（本机开发用）。
  - 保留反代子路径（如 `https://example.com/hearth`）；拒绝带用户名/密码、查询参数或片段的地址。
  - 在线调用 `GET {server}/api/v1/instance`，成功后展示站点名称、描述、注册模式和版本；明确显示失败原因。
  - 探测失败时停留在连接页并显示错误；探测成功后才写入当前地址和最近连接。
- **粘贴深链**：连接页粘贴 `hearth://connect?u=<server>&i=<invite>`，解析后探测并连接；邀请码只用于本次打开的 URL 查询参数，不写入最近连接。
- **最近连接**：最多 8 条，显示站点名和主机；点击可回填，可清空。
- **远程 WebView**：连接成功后用 `WebviewWindowBuilder` 打开 `{server}/`（带邀请码时为 `{server}/?invite=...`），窗口标题 `Hearth`，默认 1280×800，最小 360×600，图标取自 `brand/hearth-icon-1024.png`。
- **同源导航限制**：远程窗口只允许停留在初次连接的 scheme/host/port；其他域名、降级协议、不同端口会被拒绝（因此外部 OAuth 登录页和站外链接目前也不会在壳内打开）。
- **注入桥**（脚本在远程窗口构建时安装，页面顶层跳转后仍生效）：

  ```js
  // 均返回 Promise；notify 在成功提交给系统通知后端后 resolve
  await window.hearthShell.notify("标题", "正文", "/post/1"); // link 可省略
  await window.hearthShell.switchServer();                     // 回到连接页
  ```

  `notify` 的 `link` 可为相对路径或与当前服务器同源的绝对 URL；点击通知动作（`tap`/`open`）时，壳会聚焦服务器窗口并导航。跨源、`javascript:`、`file:` 等链接会被忽略。
- **切换服务器**：`switch_server` 打开/聚焦连接页后关闭远程窗口；选择另一个服务器会重建远程窗口。
- **持久化**：当前地址与最近连接存放在 Tauri 的 app data 目录的 `shell-state.json`，不含登录口令或 token。
- **ACL**：自定义命令由 Tauri capability 明确授权。连接页可使用状态/探测/打开命令；远程窗口只允许 `notify` 与 `switch_server`。远程内容不会获得文件、Shell 或其他任意命令。

未实现的可选项：托盘/应用菜单、自动更新、操作系统级 `hearth://` 协议注册、站外链接交给系统浏览器。

## 技术栈与已验证版本

| 项目 | 版本 |
| --- | --- |
| 桌面框架 | Tauri 2（Rust crate `tauri` / `tauri-build`） |
| Rust | rustc 1.100.1 / cargo 1.100.1（stable，x86_64-unknown-linux-gnu） |
| Tauri CLI | 2.13.1（`@tauri-apps/cli ^2`，见 `package-lock.json`） |
| 通知插件 | tauri-plugin-notification 2.8.1 |
| HTTP / URL / 序列化 | reqwest 0.12（blocking + rustls）、url 2、serde / serde_json |
| 前端 | 原生 HTML/CSS/JS（`ui/`，无 CDN、无外部字体、无 Tauri JS API 包，远程桥使用 `withGlobalTauri`） |
| Node / npm | Node 22.22.1 / npm 9.2.0（仅构建用） |
| 验证主机 | Ubuntu 26.04.1 LTS x86_64 |
| WebKitGTK / JavaScriptCoreGTK | 2.52.6 / 2.52.6（运行时；开发包以私有 sysroot 提供） |
| libsoup | 3.6.6 |
| GTK 3（pkg-config） | 3.24.52 |

Tauri 已实际编译并打出 `.deb`，没有启用 Electron 回退。

## Linux 构建（推荐：无需 sudo 的 WebKit 开发包）

适用：Debian/Ubuntu x86_64，已有 GTK 3 开发 pkg-config、系统 WebKitGTK 4.1 运行时、Node 20+、`dpkg-deb`/`apt-get`、`pkg-config`。脚本会把 WebKitGTK/JSC/libsoup 等开发 `.deb` 下载到 `~/.cache/hearth-debs`，解包到 `$HOME/local/sysroot`，并生成 `desktop/env.sh`；不会运行 `apt-get install`。

```bash
cd desktop
./setup.sh                 # 检查 Rust/Node、下载并解包开发包、生成 env.sh 和图标
./scripts/build-linux.sh   # 发布构建 + .deb，并复制到 desktop/dist/
```

`./setup.sh` 每次都会重新生成 `env.sh` 和 `src-tauri/icons/`。`env.sh` 是生成文件，已忽略，含本机绝对路径，不应当提交。

如果系统已有 Tauri 2 的 Linux 依赖并有 sudo：

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev \
  libayatana-appindicator3-dev librsvg2-dev patchelf \
  build-essential curl wget file libssl-dev
cd desktop
npm ci
npm run build:linux
```

只做 Rust 发布构建（不打包）：

```bash
cd desktop
source env.sh              # 或你的系统包环境
cd src-tauri
cargo build --release
```

产物（文件名以构建机版本为准）：

- `desktop/src-tauri/target/release/hearth-desktop`
- `desktop/src-tauri/target/release/bundle/deb/Hearth_0.3.0_amd64.deb`
- `desktop/dist/` 下是 `scripts/build-linux.sh` 从上面复制出的最终交付文件。

### 网络说明

本机曾观察到 cargo 直连 crates.io 很慢。构建时可为本机配置可用的 crates.io 镜像（例如 `~/.cargo/config.toml` 中把 `crates-io` 的 source replacement 指到镜像）；这是构建环境选择，不属于项目依赖。CI 使用 runner 默认网络。Tauri CLI 调用的是 `PATH` 里的 `cargo`。

## Windows 构建

以下配置已写入项目，但**本次 Linux 环境中没有实际运行 Windows 构建**，需要 Windows 机器或 GitHub Actions 复核：

1. 安装 Visual Studio 2022 Build Tools（“使用 C++ 的桌面开发”）、Rust stable MSVC 工具链、Node.js 22、WebView2 Runtime（Windows 11 自带；Windows 10 可安装 Evergreen Runtime）。
2. 在仓库根目录：

   ```powershell
   cd desktop
   npm ci
   npm run build:win
   ```

3. 预期产物：`desktop\src-tauri\target\release\hearth-desktop.exe` 和 `desktop\src-tauri\target\release\bundle\nsis\Hearth_0.3.0_x64-setup.exe`（NSIS 由 Tauri bundler 下载工具生成；未做代码签名）。

`npm run build:win` 只请求 NSIS target，不请求 MSI。Windows 上 `.deb` 脚本不适用。

## GitHub Actions

[`.github/workflows/desktop.yml`](../.github/workflows/desktop.yml) 提供两个独立任务：

- `ubuntu-24.04`：安装 apt 依赖、Node 22、Rust stable，`npm ci`，运行 `bash scripts/build-linux.sh`，上传 release 二进制与 `.deb`。
- `windows-latest`：Node 22、Rust stable，`npm ci`、`npm run build:win`，上传 `.exe` 与 NSIS 安装器。

触发方式为 `workflow_dispatch`，或 `desktop/**` / 工作流文件改动。**交付时该工作流尚未在 GitHub 上运行过**；上面的本地 Linux 构建已验证，Windows 任务和远端 CI 环境仍需实跑确认。

## 数据与安全边界

- 状态文件（Tauri `app_data_dir`）：
  - Linux：`~/.local/share/dev.hearth.desktop/shell-state.json`（设置 `XDG_DATA_HOME` 时为其下 `dev.hearth.desktop/`）。
  - Windows：`%APPDATA%\dev.hearth.desktop\shell-state.json`（按 Tauri 的平台目录规则）。
  - 内容只有 `serverUrl` 和 `recents`，**不保存 cookie、密码或 token**。
- Web 登录态由各平台原生 WebView 管理；不同平台不共享登录态。
- 服务器地址必须为 HTTPS，HTTP 仅限回环地址；拒绝 URL 中的凭据与查询参数。
- `/api/v1/instance` 响应用 512 KiB 上限、12 秒总超时/6 秒连接超时、最多 3 次重定向读取；展示字段会清洗控制字符并截断。
- 连接页使用本地打包资源，无外部 CDN。`tauri.conf.json` 中 `csp` 为 `null`；如后续引入外部资源或改写页面，建议为本地窗口加回严格 CSP。
- 自定义命令权限在 `src-tauri/build.rs` 中用 `AppManifest::commands(...)` 声明，capability 在 `src-tauri/capabilities/`。远程 capability 的 URL 模式为 `https://*:*` 与 `http://*:*`，实际访问仍由窗口 label 和 `on_navigation` 同源限制共同约束。
- 未做代码签名、公证、自动更新、权限隔离沙箱之外的额外加固。

## 已知限制与未验证项

- **与真实服务端的联调**：本机没有可用的真实 Hearth Web 服务实现，端到端探测/桥接以 `localhost` 上的本地 fixture 完成。若项目 Web 端尚未实现 `GET /api/v1/instance` 或字段与 `name` / `registration` / `inviteRequired` 等预期不同，需要和 Web 端对齐接口。
- **Windows / NSIS / CI**：未在本机实跑；只完成源码、配置、构建命令与工作流。
- **系统通知的实际显示与点击**：在无桌面通知服务的 Xvfb 会话中，注入桥调用 `notify` 返回成功，证明 ACL、命令和插件调用链打通；实际 toast 外观、桌面环境对 `open` 动作的支持、点击后导航仍需在带通知服务的 GNOME/KDE 上人工验收。`open`/`tap` 动作与链接域名限制有代码路径和单元测试，但没有真实点击验收记录。
- **首次连接页的人工鼠标/键盘验收**：在无窗口管理器的 Xvfb 下已用真实 release 二进制验证页面渲染、已保存地址启动、远程桥注入、通知调用、同源重定向，以及 `switchServer` 自动切回连接页并展示最近连接。受无 WM 的合成输入限制，未能可靠模拟地址输入/按钮点击；连接页的输入、预览、深链解析、错误态和 360×600 窄屏由浏览器级测试脚本（mock Tauri invoke）覆盖，Rust 的 URL 规范化、导航限制、通知链接与实例解析由 `cargo test --lib` 覆盖。建议在真实桌面再做一次人工点击走查。
- **同源限制**：站外链接和第三方登录跳转不会在窗口内打开；需要后续增加“系统浏览器打开”的明确交互。
- 没有托盘/菜单、自动更新、操作系统协议注册；深链目前仅支持粘贴。
- Linux 的私有 sysroot 脚本按 x86_64 路径编写；其他架构需调整包路径或直接安装系统开发包。AppImage 未构建（脚本只做 `.deb`）。

## 验证记录

### 自动化

```text
cargo test --lib
running 5 tests
test tests::navigation_is_limited_to_same_origin ... ok
test tests::server_url_rejects_unsafe_or_ambiguous_input ... ok
test tests::server_url_accepts_https_and_loopback_http ... ok
test tests::notification_links_must_stay_on_the_configured_server ... ok
test tests::probe_parses_a_camel_case_instance_and_skips_empty_features ... ok
test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

完整日志：`build-logs/unit-tests.log`。其中实例解析测试专门覆盖 camelCase 的 `inviteRequired` / `minClientVersion`，并确认空 feature 被过滤。

浏览器级 UI 测试（临时 Playwright-core 脚本，非仓库运行依赖）验证了首次页面、探测成功预览、深链解析、失败提示和 360×600 视图，均无控制台错误。

### 真实 release 二进制的 Xvfb 走查

用本地 fixture 服务器（`/api/v1/instance` + 模拟 Web SPA）和隔离的 `XDG_DATA_HOME`，以 `GDK_BACKEND=x11` 启动 `hearth-desktop`：

1. 连接页渲染正常（1280×800，标题 `Hearth`）。
2. 预置服务器地址后启动，远程 WebView 加载 fixture；页面检测到 `window.hearthShell.notify` 与 `switchServer` 均为 function。
3. 修正 capability 后再次启动，fixture 页面显示 `notify 调用：成功`。
4. 使用 `/?autoswitch=1` 让远程页调用 `switchServer()`；连接页出现，输入框显示已保存 URL，最近连接显示“炉边测试站 / localhost:8766”。这同时验证了远程 ACL、`switch_server` 和连接页的最近连接读取。

说明：Xvfb 会话没有通知 daemon，也没有窗口管理器；这里验证的是应用链路，不等同于真实桌面上的系统通知外观/点击与人工交互验收。

### 构建日志

- `build-logs/setup.log`：`./setup.sh` 成功，版本、私有 sysroot 检查与图标生成记录。
- `build-logs/cargo-release.log`：`cargo build --release` 成功。
- `build-logs/tauri-build.log`：`npm run build:linux` 成功与 bundle 输出。
- `build-logs/build-info.txt`：最终二进制/安装包大小、SHA-256 与主机信息。

## 目录结构

```text
desktop/
├── ui/                        连接页（index.html / styles.css / app.js + 品牌图标）
├── src-tauri/
│   ├── src/lib.rs             窗口、桥、命令、通知动作、单元测试
│   ├── build.rs               生成应用命令 ACL
│   ├── capabilities/          连接页与远程窗口的能力声明
│   ├── permissions/autogenerated/  build.rs 生成的 allow/deny 权限
│   ├── tauri.conf.json
│   ├── Cargo.toml / Cargo.lock
│   └── icons/                 从品牌源生成的图标
├── scripts/build-linux.sh
├── setup.sh                   无 sudo 的本地构建环境
├── dist/                      最终二进制与 .deb
├── build-logs/                构建/测试日志
└── README.md
```
