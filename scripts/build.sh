#!/usr/bin/env bash
# 构建 Web + Go 服务端（把 web/dist 内嵌进 server/static 后编译单二进制）
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.local/go/bin:$PATH"
cd "$ROOT/web"
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
# 根路径部署保持默认 /；子路径部署（如演示站点 /hearth/）使用 VITE_BASE=/hearth/ ./scripts/build.sh
VITE_BASE="${VITE_BASE:-/}" npm run build
rm -rf "$ROOT/server/static"
mkdir -p "$ROOT/server/static"
cp -R dist/. "$ROOT/server/static/"
touch "$ROOT/server/static/.gitkeep"
cd "$ROOT/server"
go build -trimpath -ldflags "-s -w" -o bin/hearth ./cmd/hearth
ls -lh bin/hearth
