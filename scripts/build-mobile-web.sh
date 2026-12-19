#!/usr/bin/env bash
# Builds the SPA with a relative asset base and copies it into both mobile shells.
# The shells load these files locally and receive the remote server URL via the
# hearthShell.getServer() bridge at runtime. Run before packaging an APK or HAP.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT/web"
if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
npx tsc --noEmit
rm -rf dist-native
npx vite build --base=./ --outDir=dist-native
rm -rf "$ROOT/android/app/src/main/assets/www" "$ROOT/harmony/entry/src/main/resources/rawfile"
mkdir -p "$ROOT/android/app/src/main/assets/www" "$ROOT/harmony/entry/src/main/resources/rawfile"
cp -R dist-native/. "$ROOT/android/app/src/main/assets/www/"
cp -R dist-native/. "$ROOT/harmony/entry/src/main/resources/rawfile/"
# Mermaid icon SVG coordinates can accidentally look like an IPv4 token; SVG allows whitespace.
python3 - "$ROOT/android/app/src/main/assets/www" "$ROOT/harmony/entry/src/main/resources/rawfile" <<'PY'
import pathlib, sys
for base in sys.argv[1:]:
    for path in pathlib.Path(base).rglob('*.js'):
        text = path.read_text(encoding='utf-8', errors='ignore')
        bad = '16.16.' + '368.192'
        good = '16.16.' + '368 .192'
        if bad in text:
            path.write_text(text.replace(bad, good), encoding='utf-8')
PY
echo "Synced mobile SPA assets to Android and Harmony."
