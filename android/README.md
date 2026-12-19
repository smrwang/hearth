# Hearth Android 空壳客户端

Hearth 的 Android 客户端：原生 Kotlin + Jetpack Compose 负责**连接服务器、权限代管和本地通知管道**；Web SPA 构建产物随 APK 内置，从本地 `https://appassets.androidplatform.net` 安全来源加载，服务器只作为 REST/WebSocket/文件后端。客户端不内置服务器地址。

- applicationId：`com.hearth.client`
- 版本：`0.2.1`
- minSdk：26（Android 8.0）
- targetSdk / compileSdk：34
- 技术栈：Kotlin 2.0.21、Jetpack Compose（BOM 2024.12.01）、AGP 8.5.2、Gradle 8.7、JDK 17
- 包内已带 Gradle Wrapper（`gradlew`、`gradle/wrapper/gradle-wrapper.jar`、`gradle-wrapper.properties`），版本与本地构建一致，均为 8.7

## 构建

前置条件：JDK 17、Android SDK（platform 34、build-tools 34.0.0）。`local.properties` 的 `sdk.dir` 指向本机 SDK，已被 `.gitignore` 忽略。

```bash
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/android-sdk
cd android
# 同步原生端 SPA（如尚未同步；产物会写入 app/src/main/assets/www）
bash ../scripts/build-mobile-web.sh
./gradlew assembleDebug --no-daemon
```

Debug APK 产物：

```
app/build/outputs/apk/debug/app-debug.apk
```

交付副本：

```
dist/hearth-android-0.2.1.apk
```

构建日志：`build.log`（仓库内保留，供核对）。

> `gradle/wrapper/gradle-wrapper.properties` 的 `distributionUrl` 指向腾讯云 Gradle 镜像，原因是本机访问 `services.gradle.org` 的 GitHub 重定向不稳定。本机离线/受限网络可直接使用；网络允许时也可改回
> `https\://services.gradle.org/distributions/gradle-8.7-bin.zip`。Wrapper 与项目本身的 Gradle 版本均为 8.7。

## 使用流程

1. 启动后进入原生连接页（Hearth 品牌色 `#E8453C` / `#FF8A5C`，深色底）。
2. 输入服务器地址（省略协议时自动补 `https://`），或扫描二维码。
3. 点“连接”：地址只做语法归一化，直接把 `serverUrl` 注入内置 SPA 的 `hearthShell.getServer()`，随即进入本地界面；服务器连通性由 SPA 的 API 请求显示，不再强制先做一次原生探测。
4. 网络错误由 SPA 显示为可重试的错误；连接页和登录页都提供“更换服务器”，登录后的移动抽屉也可切换。
5. 下次启动若已有 `serverUrl` 会直接进入内置 SPA；切换服务器只更新运行时地址，不重新下载界面。

支持的二维码 / 深链内容：

```
hearth://connect?u=<URL 编码后的服务器地址>&i=<邀请码>
https://chat.example.com
https://chat.example.com/hearth            # 保留子路径部署前缀
https://chat.example.com/hearth/connect?i=<邀请码>
https://chat.example.com/hearth/embed/connect?invite=<邀请码>
```

- 服务器基础地址可以带路径前缀（例如 `/hearth`），二维码与连接页都会保留；运行时地址原样注入 SPA 的 API/WS 基址。
- `/connect` 与 `/embed/connect` 形式的地址会去掉连接页后缀并保留部署前缀；`?invite=` / `?i=` 会作为邀请码带入 Web 首屏。

- `hearth://connect` 也通过 Android VIEW Intent Filter 注册（`host="connect"`），可预填连接页。
- 带 `i` 时，初始 UI 地址为 `https://appassets.androidplatform.net/index.html#/?invite=<URL 编码后的邀请码>`，由本地 HashRouter 读取并带入注册；URL 输入与二维码解析失败仍会给中文提示。
- 扫描二维码并成功解析后直接连接；“上次服务器”一键连接。
- 原生 `ServerProbe` 的实例探测仅保留作兼容/诊断代码，不再位于连接关键路径。

## WebView 能力

- JavaScript、DOM Storage、database/IndexedDB 支持、宽视口；`mediaPlaybackRequiresUserGesture=false`（通话/媒体）。
- 返回键：WebView 可后退时先 `goBack()`，否则退出；
- 文件上传：`WebChromeClient.onShowFileChooser` 接 `ACTION_GET_CONTENT`（`CATEGORY_OPENABLE`、`*/*`，尽量遵循 `accept` 与多选模式），结果通过 `ValueCallback<Array<Uri>>` 回传。
- 摄像头 / 麦克风：Manifest 已声明 `CAMERA`、`RECORD_AUDIO`；Web 调用 `getUserMedia` 时，`onPermissionRequest` 按 `request.origin` 校验同源后，再申请 Android 运行时权限。只授予实际获得授权的 `RESOURCE_VIDEO_CAPTURE` / `RESOURCE_AUDIO_CAPTURE`，其他资源拒绝。未实现原生通话逻辑，音视频由 Web 的 WebRTC 完成。
- 本地资源：`WebViewClient.shouldInterceptRequest` 从 APK `assets/www/` 提供 HTML/JS/CSS/图片/字体，缺失的 JS/CSS 返回 404（不回退到 index.html）；仅无扩展名的客户端路由回退 index.html。导航只允许本地 `appassets` 源留在 WebView；所有 http(s) 链接（包括服务器附件和站点页面）交给系统浏览器/下载器，`mailto:` / `tel:` / `sms:` 交给对应应用；未知 scheme、`javascript:`、`intent:` 等直接拦截。
- 不跳过 TLS 错误，不启用 file URL 跨域访问。连接到 https 服务器时 `MIXED_CONTENT_NEVER_ALLOW`；显式选择 http 开发服务器时仅对该场景放开混合内容，以允许本地 https 页面访问 http API。
- 明文 HTTP：`usesCleartextTraffic=true`，仅为兼容本机/受信局域网开发服务器；正式部署应使用 HTTPS。本地内置页面本身处于安全上下文，因此 WebRTC `getUserMedia` 不再依赖服务器是否 HTTPS。
- 下载：`DownloadListener` 将 HTTP(S) 下载交给系统浏览器/下载器；`blob:` 由页面临时生成，提示用户打开图片预览后长按保存。当前不实现 `target=_blank` 多窗口与原生推送 SDK。

## JS Bridge

Web 页面可调用：

```js
window.hearthShell.notify(title, body, link)
window.hearthShell.switchServer()
window.hearthShell.getServer()
```

由于 `docs/API_CONTRACT.md` 把 Android 注入对象写作 `HearthShell`，而设计/简报使用 `hearthShell`，同一对象以**两个名字**注册，行为一致：

```js
window.HearthShell.notify(...)
```

| 方法 | 行为 |
| --- | --- |
| `notify(title, body, link)` | 在**当前页面 host 等于已连接服务器 host** 且运行时已授权时，发本地系统通知。`link` 是可选的 Web 内路由/URL，用户点通知后由 Web 消费。标题最多 120 字符，正文最多 600 字符，link 最多 2048 字符。缺权限时会尝试申请 `POST_NOTIFICATIONS`。 |
| `switchServer()` | 在 UI 线程清掉当前 `serverUrl`、保留 `lastServerUrl`，卸载 WebView 并回到原生连接页。只有可信页面可以调用。 |
| `getServer()` | 返回规范化后的当前服务器基础 URL。 |

通知：
- 通道 `hearth_notifications`（“Hearth 通知”），importance high，通知会显示标题、正文、应用小图标。
- Android 13+ Manifest 声明 `POST_NOTIFICATIONS`，进入 WebView 时申请一次；`notify` 发现尚未授权会再次尝试申请。
- 通知的 PendingIntent 打开 `MainActivity`（`singleTop`）并携带 link。WebView 加载完成后（`onPageFinished` 且无主框架错误），客户端执行一次注入脚本：
  1. 若 `window.__hearthOpenLink` 是函数，调用 `window.__hearthOpenLink(link)`；
  2. 否则短暂等待 SPAs hydration 后，同源且为 http(s) 的 link 用 `window.location.assign` 导航；跨源和非 http(s) link 忽略。
- 通知链路是“页面 WebSocket 在线 + 本地通知”，没有接入 FCM/厂商推送；应用进程被杀后不会收到新的页面 WS 事件。系统可能延迟或限制后台通知。
- 通知使用 `NotificationCompat`，没有额外大图标/头像。

## 安全边界与已知限制

- 只接受 http/https；拒绝 URL 内嵌账号密码；校验 host/port；去掉末尾 `/`。
- WebView 注入的 bridge 仅含上表三个无特权方法，不暴露文件、Cookie、Token、剪贴板或任意 URL 读取。
- JS Bridge 只在同 host 的 http(s) 页面可用；WebView 不能跳到任意外部网站并继续持有 bridge。
- `serverUrl`、`lastServerUrl` 保存在应用私有 SharedPreferences（`hearth_shell`），不持久化账号/密码/聊天内容；Manifest 关闭应用备份，并通过 `data_extraction_rules` / `backup_rules` 排除全部备份与设备迁移数据。
- 只支持一个“当前服务器”，没有多服务器资料/profile 管理。`switchServer` 后需要重新连接。
- WebView 只从本地 `https://appassets.androidplatform.net/index.html`（可带 invite）启动；不保存/恢复 SPA 内部当前路由。旋转/尺寸变化已通过 `android:configChanges` 尽量保持 WebView 实例，不重建页面；进程被杀后重新从本地根地址加载。
- 同 host 校验不比较端口；这是有意简化，正常部署一个 host 只运行一个源。若服务器从裸域 302 到其他 host（例如 `example.com` → `www.example.com`），重定向会交给系统浏览器，需要在连接页输入最终域名。
- 本地通知、系统浏览器跳转的失败路径取决于设备是否有对应组件；没有设备时不宣称已验证。
- Release 包目前使用 debug 签名且未开启混淆（`release { signingConfig = debug; minifyEnabled = false }`），仅用于内部验收；正式发布前需要自己的签名密钥与 R8 配置（`proguard-rules.pro` 已保留 `HearthBridge` 的 `@JavascriptInterface` 方法）。
- **未在真机/模拟器上运行**：本环境没有可用 Android 设备或 emulator。已验证的是 `./gradlew assembleDebug --no-daemon` 构建、APK 结构与清单合并；二维码扫描、运行时权限、摄像头/麦克风、文件选择器、系统通知、通知点击回链、WebRTC、旋转和前后台切换等交互仍需设备验收。

## 代码结构

```
app/src/main/java/com/hearth/client/
  MainActivity.kt        单 Activity、深链/通知 Intent、edge-to-edge
  Models.kt              ConnectPrefill/InstanceInfo、Prefs 常量
  ServerProbe.kt         URL 规范化、二维码/深链解析、/api/v1/instance、错误映射
  HearthBridge.kt        @JavascriptInterface 安全桥
  HearthNotifications.kt 通知通道与 PendingIntent
  ui/Theme.kt            Hearth 深色主题
  ui/HearthApp.kt        连接页 ↔ WebView 与 SharedPreferences 状态
  ui/ConnectScreen.kt    Compose 连接页、扫码、探测结果/错误、上次服务器
  ui/WebScreen.kt        WebView、返回键、文件上传、媒体权限、错误覆盖、通知回链注入
app/src/main/
  AndroidManifest.xml    权限、hearth://connect、CaptureActivity、备份排除规则声明
  res/drawable*          图标、扫码/返回/刷新/通知小图标
```

## 与 Web 端的约定

- 入口：`{base}/`；可带 `?invite=...`。基础 URL 不带尾斜杠。
- 接通后由 Web 自动登录/引导注册；壳层不做任何账号逻辑。
- Web 要展示“切换服务器”按钮时调用 `hearthShell.switchServer()`。
- 可选实现 `window.__hearthOpenLink = function(link) { ... }` 来处理通知点击；不实现则客户端对同源导航自动回退。
- 摄像头/麦克风请求必须来自已连接服务器 host；建议生产环境全程 HTTPS。
