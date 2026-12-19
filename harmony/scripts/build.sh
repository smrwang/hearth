#!/usr/bin/env bash
# Builds the Hearth HarmonyOS shell and signs it with the local 本地调试签名材料
# OpenHarmony debug-profile materials.
#
# Usage:
#   bash scripts/build.sh
#   CT=/path/to/command-line-tools bash scripts/build.sh
#
# Why staging is required: hvigor 5.18 rejects non-ASCII project paths. This
# project lives under a Chinese directory, so the script builds a clean copy in
# an ASCII temporary directory and copies only the final artifacts back to dist/.
set -euo pipefail

PROJ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CT="${CT:-$HOME/ohos/command-line-tools}"
LIB="$CT/sdk/default/openharmony/toolchains/lib"
export DEVECO_SDK_HOME="$CT/sdk"
export JAVA_HOME="${JAVA_HOME:-$HOME/.local/share/jdk/current}"
export NODE_HOME="$CT/tool/node"
export PATH="$CT/bin:$CT/tool/node/bin:$JAVA_HOME/bin:$PATH"

if [[ ! -x "$CT/bin/hvigorw" ]]; then
  echo "hvigorw not found at $CT/bin/hvigorw. Set CT to the command-line-tools root." >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 is required for profile metadata updates." >&2
  exit 1
fi
if [[ ! -f "$LIB/hap-sign-tool.jar" ]]; then
  echo "hap-sign-tool.jar not found under $LIB." >&2
  exit 1
fi
if [[ ! -f "$PROJ/sign/OpenHarmonyApplication.pem" || ! -f "$PROJ/sign/profile.json" ]]; then
  echo "Signing materials are missing from $PROJ/sign." >&2
  exit 1
fi

read -r BUNDLE_NAME VERSION_NAME VERSION_CODE < <(
  python3 - "$PROJ/AppScope/app.json5" <<'PY'
import json
import sys
with open(sys.argv[1], encoding='utf-8') as handle:
    app = json.load(handle)['app']
print(app['bundleName'], app['versionName'], app['versionCode'])
PY
)

DIST="$PROJ/dist"
mkdir -p "$DIST"
BUILD_LOG="$DIST/build.log"
SIGN_LOG="$DIST/sign.log"
FINAL_HAP="$DIST/hearth-harmony-${VERSION_NAME}.hap"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/hearth-harmony-build.XXXXXX")"
cleanup() {
  rm -rf "$STAGE"
}
trap cleanup EXIT

echo "== 1/4 Stage clean source (ASCII path) =="
echo "source: $PROJ"
echo "stage : $STAGE"
cp -a "$PROJ"/. "$STAGE"/
rm -rf "$STAGE/.hvigor" "$STAGE/build" "$STAGE/entry/build" \
       "$STAGE/oh_modules" "$STAGE/entry/oh_modules" "$STAGE/dist"

cd "$STAGE"
set +e
hvigorw --mode module -p module=entry@default -p product=default \
  -p buildMode=release assembleHap --no-daemon 2>&1 | tee "$BUILD_LOG" | tail -n 40
BUILD_STATUS=${PIPESTATUS[0]}
set -e
if [[ "$BUILD_STATUS" -ne 0 ]]; then
  echo "hvigor assembleHap failed (exit $BUILD_STATUS). Full log: $BUILD_LOG" >&2
  exit "$BUILD_STATUS"
fi

UNSIGNED_HAP="$STAGE/entry/build/default/outputs/default/entry-default-unsigned.hap"
if [[ ! -f "$UNSIGNED_HAP" ]]; then
  echo "Unsigned HAP missing after build: $UNSIGNED_HAP" >&2
  exit 1
fi

echo "== 2/4 Prepare debug profile for $BUNDLE_NAME =="
SIGN_DIR="$STAGE/.hearth-sign"
mkdir -p "$SIGN_DIR"
cp "$PROJ/sign/OpenHarmonyApplication.pem" "$SIGN_DIR/app-cert.pem"
python3 - "$PROJ/sign/profile.json" "$SIGN_DIR/profile.json" \
  "$BUNDLE_NAME" "$VERSION_NAME" "$VERSION_CODE" <<'PY'
import json
import sys
src, dst, bundle, version_name, version_code = sys.argv[1:6]
with open(src, encoding='utf-8') as handle:
    profile = json.load(handle)
profile.setdefault('bundle-info', {})['bundle-name'] = bundle
profile['version-name'] = version_name
profile['version-code'] = int(version_code)
with open(dst, 'w', encoding='utf-8') as handle:
    json.dump(profile, handle, ensure_ascii=False, indent=2)
PY

echo "== 3/4 Sign and verify =="
{
  echo "== sign profile =="
  java -jar "$LIB/hap-sign-tool.jar" sign-profile -mode localSign \
    -keyAlias "openharmony application profile debug" -signAlg SHA256withECDSA \
    -profileCertFile "$LIB/OpenHarmonyProfileDebug.pem" \
    -inFile "$SIGN_DIR/profile.json" \
    -keystoreFile "$LIB/OpenHarmony.p12" \
    -outFile "$SIGN_DIR/profile.p7b" \
    -keyPwd 123456 -keystorePwd 123456
  echo "== sign HAP =="
  java -jar "$LIB/hap-sign-tool.jar" sign-app -mode localSign \
    -keyAlias "openharmony application release" -signAlg SHA256withECDSA \
    -appCertFile "$SIGN_DIR/app-cert.pem" \
    -profileFile "$SIGN_DIR/profile.p7b" \
    -inFile "$UNSIGNED_HAP" \
    -outFile "$SIGN_DIR/hearth-harmony-signed.hap" \
    -keystoreFile "$LIB/OpenHarmony.p12" \
    -keyPwd 123456 -keystorePwd 123456
  echo "== verify HAP =="
  java -jar "$LIB/hap-sign-tool.jar" verify-app \
    -inFile "$SIGN_DIR/hearth-harmony-signed.hap" \
    -outCertChain "$SIGN_DIR/cert-chain.cer" \
    -outProfile "$SIGN_DIR/verified-profile.p7b"
} 2>&1 | tee "$SIGN_LOG"

echo "== 4/4 Copy final artifact =="
cp "$SIGN_DIR/hearth-harmony-signed.hap" "$FINAL_HAP"
SIZE_BYTES="$(stat -c '%s' "$FINAL_HAP")"
SHA256="$(sha256sum "$FINAL_HAP" | awk '{print $1}')"
BUILT_AT="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"

cat > "$DIST/BUILD_INFO.txt" <<EOF
application: Hearth HarmonyOS shell
bundleName: $BUNDLE_NAME
versionName: $VERSION_NAME
versionCode: $VERSION_CODE
hap: $FINAL_HAP
sizeBytes: $SIZE_BYTES
sha256: $SHA256
builtAtUtc: $BUILT_AT
signing: local OpenHarmony debug profile (本地调试签名材料 materials)
EOF

echo "HAP: $FINAL_HAP"
echo "size: $SIZE_BYTES bytes"
echo "sha256: $SHA256"
echo "build log: $BUILD_LOG"
echo "sign log : $SIGN_LOG"
