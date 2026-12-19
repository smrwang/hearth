#!/usr/bin/env bash
# Build the Linux release binary + .deb and collect deliverables in desktop/dist.
set -euo pipefail
DESKTOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$DESKTOP_DIR"
# setup.sh generates env.sh for the no-sudo local sysroot. CI runners
# already have system packages and do not need it.
if [ -f "$DESKTOP_DIR/env.sh" ]; then
  # shellcheck disable=SC1091
  . "$DESKTOP_DIR/env.sh"
fi
npm run build:linux
mkdir -p dist
cp src-tauri/target/release/hearth-desktop dist/hearth-desktop
shopt -s nullglob
debs=(src-tauri/target/release/bundle/deb/*.deb)
if [ "${#debs[@]}" -eq 0 ]; then
  echo "No .deb produced under src-tauri/target/release/bundle/deb" >&2
  exit 1
fi
cp "${debs[@]}" dist/
ls -lh dist
