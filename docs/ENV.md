# 构建环境参考

以下是本地/CI 构建 Hearth 所需工具链的通用说明，不包含任何特定部署环境的信息。

- Go：1.27+（见 `server/go.mod`）；确保 `go` 在 `PATH` 中。
- Node：20+；`npm ci` 与 `npm run build` 可用。
- JDK：17+；设置 `JAVA_HOME`。
- Android：Android SDK Platform 34、Build Tools 34；Gradle wrapper 随仓库提供。
- HarmonyOS：DevEco command-line-tools（含 `hvigorw` 与签名工具）；构建前设置 `DEVECO_SDK_HOME` 指向 SDK 根目录，并设置 `JAVA_HOME`、`NODE_HOME`、`PATH`。
- 桌面：Rust stable + Tauri 2 所需系统库；Linux 与 Windows 构建步骤见 `desktop/README.md`。
- 后端测试：`cd server && go vet ./... && go test ./...`。
- 前端构建：`cd web && npm ci && npm run build`。

签名材料仅用于调试/测试，不要提交任何真实开发者证书、密钥或授权码。
