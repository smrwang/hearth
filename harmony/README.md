# Hearth HarmonyOS NEXT 客户端

Hearth 的 HarmonyOS NEXT 客户端，使用 ArkTS / ArkUI Stage 模型。原生层负责连接解析、站点偏好、扫码、运行时权限、文件选择、通知和 Web 导航；Web SPA 构建产物随 HAP 内置在 `resources/rawfile`，ArkWeb 通过 `onInterceptRequest` 在专用 HTTPS 源 `https://appassets.harmony.invalid` 下提供这些本地资源（规避 resource/file 协议的本地资源跨域拦截），页面从 `https://appassets.harmony.invalid/index.html` 加载，服务器只作为 REST/WebSocket/文件后端（含 Web 侧已有的 1:1 WebRTC）。

当前版本：`0.2.1`，Bundle：`com.hearth.client`。

- 工程位置：本目录（`harmony/`）
- 构建目标：HarmonyOS 5.1.0（API 18）
- 最低兼容：HarmonyOS 5.0.0（API 12，`compatibleSdkVersion`）
- 运行形态：单 UIAbility、单模块 entry、Stage 模型
- 已声明权限：`INTERNET`、`CAMERA`、`MICROPHONE`

## 已实现

### 原生连接页（`pages/ConnectPage.ets`）

- Hearth 品牌图标、`#E8453C` / `#FF8A5C` 渐变与中文界面。
- 服务器地址输入框，初始值为 `https://`。
- 支持以下输入（均保留部署路径前缀，例如 `/hearth`）：
  - `https://hearth.example.com[/hearth]`（也接受 HTTP）
  - `hearth://connect?u=<urlencoded 基础地址>&i=<invite>`
  - `https://hearth.example.com[/hearth]/?invite=<code>`
  - `https://hearth.example.com[/hearth]/connect?i=<code>` 或 `/embed/connect?invite=<code>`
- 扫码使用 Scan Kit：仅请求二维码类型，支持从相册选择；设备不支持扫码时给出中文提示并保留手动输入。
- URL 先归一化为站点基础地址（保留 `/hearth` 等路径前缀，拒绝带用户名/密码的 URL），不再强制先做实例探测：点击“连接”即保存地址、注入 `hearthShell.getServer()` 并打开本地 SPA。站点连通性、注册方式等由 SPA 请求并显示。
- 原生连接页与登录页都提供“更换服务器”；连接信息和邀请码只保存在本机。
- 识别到邀请码时，本地 UI 初始地址为 `https://appassets.harmony.invalid/index.html#/?invite=<urlencode(code)>`，由 HashRouter 读取并带入注册。
- 原生 `probeInstance` 仅保留作兼容/诊断代码，不再阻塞连接按钮；探测与 Web 首次加载的失败由 SPA 的中文错误层和重试按钮呈现。

### Web 壳（`pages/BrowserPage.ets`）

- ArkWeb `<Web>` 加载内置 `https://appassets.harmony.invalid/index.html`，由 `onInterceptRequest` 从 rawfile 返回 index/assets，仅此源留在 WebView 内；其他 HTTP(S) 顶层链接交系统浏览器；页面在安全区内布局，背景使用 `expandSafeArea` 延伸到状态栏/底部区域，不使用 API 23/26 的 immersion/material 新接口。
- 返回键通过 `onBackPress` 调用 WebView 历史返回；没有历史时交回系统。
- 注入 `window.hearthShell`：
  - `notify(title, body, link)`：发送本地通知。
  - `switchServer()`：返回原生连接页更换服务器。
  - `getServer()`：返回当前服务器基础地址；内置 SPA 用它设置运行时 API/WS 基址并按服务器隔离登录状态。
- 通知点击通过 `WantAgent.parameters.link` 回到 Ability；冷启动和已运行（`onNewWant`）两种路径均在本地 SPA 就绪后，通过 `runJavaScript` 调用 `window.__hearthOpenLink` 在本地 HashRouter 内导航，跨源绝对链接交给系统浏览器。
- WebRTC：处理 `onPermissionRequest`，仅按请求申请 `CAMERA` / `MICROPHONE`，调用 `requestPermissionsFromUser` 后再 `grant` / `deny`；内置 `https://appassets.harmony.invalid` 页面视为受信本地页，远程页面仍校验同源。完整的 1:1 音视频逻辑仍由 Web 应用实现。
- `onShowFileSelector`：为普通文件选择和文件多选打开 `DocumentViewPicker`（最多 20 个）；文件夹/保存模式暂返回空结果并提示。
- 顶层 HTTP(S) 导航（包括附件与服务器页面）交给系统浏览器打开，WebView 保持在本地 SPA；这避免外部页面访问原生 JS Bridge，也让下载由系统处理。
- 页面加载错误与 HTTP 4xx/5xx 显示中文错误层，提供“重试”和“更换服务器”。

### 生命周期、偏好与通知

- `EntryAbility` 启动时读取已保存站点：有站点则直接打开 Web 壳，否则打开连接页。
- `launchType` 显式设为 `singleton`，保证通知点击走 `onNewWant` 热启动路径。
- Notification Kit：
  - 首次启动后在内容加载完成时请求一次通知启用（Preferences 记录是否已询问，避免反复弹窗）。
  - 使用 `SOCIAL_COMMUNICATION` 通知槽，`WantAgent` 启动 `EntryAbility` 并携带 `link`。
- 偏好使用 `@kit.ArkData` 的 Preferences，存储名 `hearth_settings`。

## 工程结构

```text
harmony/
├── AppScope/
│   ├── app.json5
│   └── resources/base/{element,media}/
├── entry/
│   ├── build-profile.json5
│   ├── oh-package.json5
│   └── src/main/
│       ├── module.json5
│       ├── resources/base/{element,media,profile}/
│       └── ets/
│           ├── entryability/EntryAbility.ets
│           ├── pages/{ConnectPage,BrowserPage}.ets
│           └── common/
│               ├── AppConfig.ets
│               ├── AppState.ets
│               ├── ConnectionParser.ets
│               ├── InstanceClient.ets
│               ├── SettingsStore.ets
│               ├── NotificationService.ets
│               └── HearthBridge.ets
├── sign/
│   ├── OpenHarmonyApplication.pem
│   └── profile.json
├── scripts/build.sh
├── build-profile.json5
├── hvigor/
└── dist/（构建产物，已在 .gitignore 中忽略）
```

## 构建

首次构建或 Web 前端更新后，在仓库根目录运行：

```bash
bash scripts/build-mobile-web.sh
```

该脚本以相对资源基址构建 `web/`，并把产物同步到 `harmony/entry/src/main/resources/rawfile/`（以及 Android 的 `assets/www/`）。

### 环境

- HarmonyOS 5.1.0 SDK（API 18）
- DevEco Studio command-line-tools（含 `hvigorw`）；已验证 hvigor 5.18.5
- JDK，脚本默认使用 `$HOME/.local/share/jdk/current`，可用 `JAVA_HOME` 覆盖
- `python3`
- 本工程的签名材料取自本机的 `$HOME/ohos/build/本地调试签名材料`，已复制到 `sign/`，不依赖构建时该目录仍存在

### 命令

```bash
cd "$HOME/桌面/工作区/Hearth/harmony"
bash scripts/build.sh
```

如需指定 command-line-tools 根目录：

```bash
CT=/path/to/command-line-tools bash scripts/build.sh
```

脚本不需要提前安装 OHPM 依赖；当前所有能力来自系统 Kit。

### 为什么构建脚本要“暂存复制”

本机 hvigor 5.18.5 的 project-inspection 会拒绝含中文等非 ASCII 字符的工程路径，直接在本目录构建会报：

```text
ERROR: Invalid project path. Detail: Please move the project to a valid path
```

因此 `scripts/build.sh` 会把源码复制到 `/tmp/hearth-harmony-build.XXXXXX`（ASCII 路径），清理 `build/`、`.hvigor/`、`oh_modules/`、`dist/` 后执行 `assembleHap`，最后只把签名好的交付物复制回 `dist/`，临时目录退出时自动删除。日志中出现的临时路径属于正常现象。

### 产物

```text
dist/hearth-harmony-0.2.1.hap   # 已签名交付物
dist/build.log                  # 最近一次 assembleHap 完整日志
dist/sign.log                   # profile 签名、HAP 签名、verify-app 日志
dist/BUILD_INFO.txt             # 版本、大小、SHA-256、构建时间
```

### 最近一次本地构建验证

2026-12-19（UTC+8）：

```text
> hvigor Finished :entry:default@PackageHap... after 841 ms
> hvigor WARN: Will skip sign 'hos_hap'. No signingConfigs profile is configured ...
> hvigor Finished :entry:assembleHap... after 1 ms
> hvigor BUILD SUCCESSFUL in 1 min 37 s 247 ms

sign-profile success
sign-app success
Find Hap Signing Block success, version: 3, block count: 3
Digest verify result: true, DigestAlgorithm: SHA-256
verify: Verify success
verify-app success
```

- 产物体积：`159845` 字节
- SHA-256：`fecdfa8a55b76a11e1c91c67b1e032e7b45d5b278bea4a81429a7460787ba0b7`

产物内 `module.json` 的关键字段：`bundleName=com.hearth.client`、`versionName=0.2.1`、`versionCode=2000001`、`targetAPIVersion=50100018`、`minAPIVersion=50000012`、`compileSdkType=HarmonyOS`。工程构建配置中 `runtimeOS=HarmonyOS`、`compatibleSdkVersion=5.0.0(12)`。

### 编译告警说明

最近一次 `CompileArkTS` 没有错误，保留以下告警：

- `scanBarcode`、`DocumentSelectMode` 等 API 标注“not supported on all devices”：属于设备能力差异；扫码和文件选择已做失败兜底。
- `getContext` 已废弃：仍可在 API 12–18 工作；后续可改为 `getUIContext().getHostContext()`。
- `sign.log` 中 `WARN - Missing parameter: outproof` 是 `verify-app` 未要求输出 proof 文件的提示，随后 `verify: Verify success`、`verify-app success`。
- `Will skip sign 'hos_hap'` 是预期行为：`build-profile.json5` 不内嵌华为签名配置，HAP 由脚本在构建后用 本地调试签名材料 材料单独签名。

## 签名

脚本使用 SDK 自带的签名工具和 `sign/` 中的 本地调试签名材料 材料：

1. 读取 `AppScope/app.json5` 中的 `bundleName`、`versionName`、`versionCode`，更新 `sign/profile.json` 的副本（原始 `sign/profile.json` 不被改动）。
2. `hap-sign-tool.jar sign-profile -mode localSign` 用 SDK 本地密钥生成本地 debug profile（示例口令仅用于本地脚本）。
3. `sign-app -mode localSign` 使用开发证书链对 release 构建的 unsigned HAP 签名。
4. `verify-app` 校验签名块与摘要。

### 安装信任范围（重要）

这是 **OpenHarmony 本地 debug profile 自签**，证书链来自 SDK 的 `OpenHarmony.p12` / `OpenHarmonyApplication.pem`，profile 的 `developer-id` 使用通用调试占位值，不是华为开发者账号签发的 HarmonyOS NEXT 发布签名。

- 适合：启用了开发者模式、信任本地调试证书的 OpenHarmony/开发板或测试设备，以及本机签名流程验证。
- 标准 HarmonyOS NEXT 零售设备通常会校验华为开发者证书、Profile 和设备 UDID，此时可能拒绝安装。需要用 DevEco Studio 的自动签名/手动签名（华为账号、AGC 证书与 profile），或准备匹配的设备 UDID。
- 在 DevEco Studio 中打开 `harmony/`，在 Project Structure → Signing Configs 配置自动签名即可生成华为调试签名；若 hvigor 已完成签名，不要再运行本脚本的本地 post-sign 步骤，或把脚本替换为对应的签名材料与口令。

脚本验证成功只证明 HAP 的签名块和文件摘要通过 `hap-sign-tool` 校验，不等于任意设备都会信任该证书。

## 安装到设备

使用 command-line-tools 里的 `hdc`（本环境默认不在 PATH，可按实际路径替换）：

```bash
HDC="$HOME/ohos/command-line-tools/sdk/default/openharmony/toolchains/hdc"
"$HDC" list targets
"$HDC" install -r dist/hearth-harmony-0.2.1.hap
"$HDC" shell aa start -a EntryAbility -b com.hearth.client
```

说明：

- 这是 HAP，不是 APK；HarmonyOS NEXT 的官方调试工具是 HDC。工程同时保留前面要求的 adb 命令形式：`adb install -r dist/hearth-harmony-0.2.1.hap`。它只适用于经适配、能识别 HAP 的 adb 调试桥（Android 原生 adb 面向 APK）；未适配时请使用上面的 `hdc install`。本环境未验证 adb 对该 HAP 的安装。
- `hdc list targets` 当前在本机返回空列表，未进行真机/模拟器安装验证。
- 安装前需在设备上开启开发者模式与 USB 调试；若报签名或 Profile 校验错误，见上节“安装信任范围”。
- 如已装旧版本且签名不一致，可先 `"$HDC" uninstall com.hearth.client`，再执行安装。
- 首次启动会请求通知启用权限；如果拒绝，可在系统设置中重新开启 Hearth 通知。相机与麦克风权限会在 Web 页面实际调用 `getUserMedia` 时按需申请。

## 连接与使用

1. 首次打开在连接页输入站点地址，或点“扫码连接”扫描 Hearth 二维码。
2. 点击“连接”，等待实例校验并确认站点信息；点击“进入 {站点名}”后保存站点并打开社区。
3. Web 页面监听 `window.hearthShell`：
   ```javascript
   window.hearthShell.notify('标题', '正文', '/chat/123');
   window.hearthShell.switchServer();
   ```
4. 点击通知会唤起 Hearth，并在 Web 就绪后加载通知中的站内链接。
5. Web 页面可请求相机/麦克风；客户端按当前页面 origin 和系统权限状态授予。

## 已知限制与未验证项

### 未验证（没有可用设备）

本环境没有 `hdc` 可连接设备，以下仅通过编译、签名与静态检查：

- 真机安装、启动、扫码、相册扫码、返回键行为
- 实例探测在不同网络/证书下的实际响应，以及真机页面的视觉布局与中文换行
- WebRTC 真实 1:1 通话、相机/麦克风系统弹窗与权限拒绝/部分授予路径
- 本地通知弹出、通知权限弹窗、点击通知冷启动/热启动的站内路由
- 文件选择、文件上传、外部链接交给系统浏览器
- 旋转/分屏/多窗口下的 Web 状态恢复

### 设计边界

- **本地通知不等于离线推送**：只有 Web 页面正在运行并调用 `notify` 时才会发通知；客户端未接入 Push Kit，应用被关闭后不会有远程推送。
- **HTTPS 证书**：客户端不跳过 TLS 校验。站点证书必须被系统信任；自签 HTTPS 证书可能使实例探测或 Web 加载失败，调试时可使用受信任证书或本机 HTTP。
- **明文 HTTP**：当前目标 API 18 下 Network Kit 默认允许明文 HTTP；未来如果把 targetSdk 升到 API 20+，需要按 HarmonyOS 网络配置文档在 `network_config.json` 中为 ArkWeb 显式开启明文，否则 Web 页的 HTTP 加载可能被拦截。
- **WebRTC 安全上下文**：Web 页面的 `getUserMedia` 还受 Web 平台安全上下文约束；生产使用应通过 HTTPS 提供站点（本机测试可用 localhost）。原生权限授予只解决系统权限，不改变 Web 侧约束。
- **系统级 URI 未注册**：`hearth://connect?...` 在连接页中通过扫码或粘贴解析；模块没有声明系统级 `hearth` scheme 的 intent-filter，因此从外部应用直接点开 `hearth://` 链接不会自动启动连接页。
- **跨源顶层导航会交给浏览器**：依赖外部 OAuth/身份提供商页面回跳的登录流程，不会自动回到 WebView；需使用同源登录或额外设计回调。
- **未接入多端在线/推送/原生聊天**：项目是薄壳，聊天与 WebRTC 完全由远端 Web 应用实现；原生层只提供桥接与系统能力。
- **通知重复 ID**：每个进程的本地通知 ID 从 1000 自增；进程重启后的首个新通知可能覆盖应用之前留下的相同 ID 通知。仅影响通知展示，不影响站内消息。
- **路径前缀**：`normalizeServerUrl` 会保留 `/hearth` 等部署前缀；同源校验另用 `originOfUrl`（scheme + host + port）。连接二维码/链接中的 `/connect`、`/embed/connect` 页后缀会去掉，`?invite=` 或 `?i=` 作为邀请码。
- **文件选择**：当前只支持普通文件选择/多选；文件夹选择、保存文件模式返回空结果。
- **系统能力差异**：扫码和 `DocumentSelectMode` 在部分设备（如部分 2in1）不可用，已做错误提示；`API 12` 兼容性仅通过编译元数据保证，未在真实 API 12 设备上验证。

## 关键源码索引

- 构建与签名：`scripts/build.sh`
- 应用配置：`AppScope/app.json5`
- 模块权限与 Ability：`entry/src/main/module.json5`
- 连接页：`entry/src/main/ets/pages/ConnectPage.ets`
- Web 壳：`entry/src/main/ets/pages/BrowserPage.ets`
- 连接解析：`entry/src/main/ets/common/ConnectionParser.ets`
- 兼容探测：`entry/src/main/ets/common/InstanceClient.ets`
- Preferences：`entry/src/main/ets/common/SettingsStore.ets`
- 通知：`entry/src/main/ets/common/NotificationService.ets`
- JS Bridge：`entry/src/main/ets/common/HearthBridge.ets`
- Ability 路由：`entry/src/main/ets/entryability/EntryAbility.ets`
- 当前 HAP：`dist/hearth-harmony-0.2.1.hap`
- 构建记录：`dist/BUILD_INFO.txt`、`dist/build.log`、`dist/sign.log`
