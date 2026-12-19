#!/usr/bin/env bash
# Reproducible build environment for the Hearth desktop shell.
# Targets Debian/Ubuntu without sudo. It never runs apt-get install; instead it
# downloads the WebKitGTK development .debs and unpacks them into a private
# sysroot under $HOME. See README.md for the system-package equivalent on
# machines where you do have sudo.
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DESKTOP_DIR"

log() { printf '\n[hearth-setup] %s\n' "$*"; }

# ---------------------------------------------------------------------------
# 1. Rust toolchain (rustup, user-local)
# ---------------------------------------------------------------------------
if [ -f "$HOME/.cargo/env" ]; then
  # shellcheck disable=SC1091
  . "$HOME/.cargo/env"
fi
if ! command -v cargo >/dev/null 2>&1; then
  log "Installing Rust (minimal profile) with rustup..."
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  # shellcheck disable=SC1091
  . "$HOME/.cargo/env"
fi
log "Rust: $(rustc --version) / $(cargo --version)"

# ---------------------------------------------------------------------------
# 2. Node dependencies and Tauri CLI
# ---------------------------------------------------------------------------
if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "Node.js 20+ and npm are required (node was not found in PATH)." >&2
  exit 1
fi
log "Node: $(node --version), npm: $(npm --version)"
log "Installing npm dependencies (@tauri-apps/cli 2)..."
npm install --no-audit --no-fund
TAURI_CLI="$DESKTOP_DIR/node_modules/.bin/tauri"

# ---------------------------------------------------------------------------
# 3. WebKitGTK development headers (Linux only, no sudo)
# ---------------------------------------------------------------------------
SYSROOT="${HEARTH_SYSROOT:-$HOME/local/sysroot}"
DEB_DIR="${HEARTH_DEB_CACHE:-$HOME/.cache/hearth-debs}"
WEBKIT_PC_DIR="$SYSROOT/usr/lib/x86_64-linux-gnu/pkgconfig"

if [ "$(uname -s)" = "Linux" ]; then
  if pkg-config --exists webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0 2>/dev/null; then
    log "System pkg-config already provides webkit2gtk-4.1, javascriptcoregtk-4.1 and libsoup-3.0."
  else
    if ! command -v dpkg-deb >/dev/null 2>&1 || ! command -v apt-get >/dev/null 2>&1; then
      echo "This Linux distribution lacks the WebKit dev packages and dpkg-deb/apt-get is unavailable." >&2
      echo "Install the Tauri 2 Linux prerequisites listed in README.md, then re-run setup.sh." >&2
      exit 1
    fi

    mkdir -p "$DEB_DIR"
    # Direct build/runtime dependencies referenced by the four WebKitGTK .pc
    # files on Ubuntu 24.04/26.04. Some may already be present in the cache.
    PACKAGES=(
      libwebkit2gtk-4.1-dev
      libjavascriptcoregtk-4.1-dev
      libsoup-3.0-dev
      libkrb5-dev
      krb5-multidev
      libbrotli-dev
      libnghttp2-dev
      libpsl-dev
      libsqlite3-dev
      libsysprof-capture-4-dev
      zlib1g-dev
    )
    log "Downloading WebKitGTK development .debs into $DEB_DIR (no sudo)..."
    for pkg in "${PACKAGES[@]}"; do
      if ! compgen -G "$DEB_DIR/${pkg}_*.deb" >/dev/null; then
        (cd "$DEB_DIR" && apt-get download "$pkg")
      fi
    done

    # Only rebuild the private sysroot when its pkg-config view is not valid.
    # The .pc files are rewritten once at extraction time, so always extract
    # into a fresh temporary directory instead of rewriting in place.
    if ! PKG_CONFIG_PATH="$WEBKIT_PC_DIR" pkg-config --exists webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0 2>/dev/null; then
      log "Unpacking .debs into private sysroot $SYSROOT ..."
      TMP_SYSROOT="$(mktemp -d "${TMPDIR:-/tmp}/hearth-sysroot.XXXXXX")"
      trap 'rm -rf "$TMP_SYSROOT"' EXIT
      for deb in "$DEB_DIR"/*.deb; do
        dpkg-deb -x "$deb" "$TMP_SYSROOT"
      done
      # The -dev packages ship linker-name symlinks (**.so -> **.so.0), while
      # the runtime libraries come from system packages. Point the three local
      # symlinks at the installed runtime libraries so the linker can resolve
      # -lwebkit2gtk-4.1, -ljavascriptcoregtk-4.1 and -lsoup-3.0 without sudo.
      LDCONFIG="$(command -v ldconfig || true)"
      [ -n "$LDCONFIG" ] || LDCONFIG=/sbin/ldconfig
      for lib in libwebkit2gtk-4.1 libjavascriptcoregtk-4.1 libsoup-3.0; do
        runtime_lib=""
        if [ -x "$LDCONFIG" ]; then
          runtime_lib="$("$LDCONFIG" -p 2>/dev/null | awk -v name="$lib.so.0" '$1==name {print $NF; exit}')"
        fi
        if [ -z "$runtime_lib" ]; then
          for candidate in "/usr/lib/x86_64-linux-gnu/$lib.so.0" "/lib/x86_64-linux-gnu/$lib.so.0"; do
            [ -e "$candidate" ] && runtime_lib="$candidate" && break
          done
        fi
        if [ -n "$runtime_lib" ] && [ -e "$runtime_lib" ]; then
          ln -sf "$runtime_lib" "$TMP_SYSROOT/usr/lib/x86_64-linux-gnu/$lib.so"
        else
          echo "Runtime library $lib.so.0 was not found on this system." >&2
          exit 1
        fi
      done
      PC_DIR="$TMP_SYSROOT/usr/lib/x86_64-linux-gnu/pkgconfig"
      for pc in "$PC_DIR"/*.pc; do
        [ -f "$pc" ] || continue
        sed -i \
          -e "s|^prefix=/usr$|prefix=$TMP_SYSROOT/usr|" \
          -e "s|^exec_prefix=/usr$|exec_prefix=$TMP_SYSROOT/usr|" \
          -e "s|/usr/|$TMP_SYSROOT/usr/|g" \
          "$pc"
      done
      rm -rf "$SYSROOT"
      mkdir -p "$(dirname "$SYSROOT")"
      mv "$TMP_SYSROOT" "$SYSROOT"
      trap - EXIT
    fi

    export PKG_CONFIG_PATH="$WEBKIT_PC_DIR${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
    unset PKG_CONFIG_SYSROOT_DIR
    if ! pkg-config --exists webkit2gtk-4.1 javascriptcoregtk-4.1 libsoup-3.0; then
      echo "WebKitGTK pkg-config check failed. Missing dependencies are listed by:" >&2
      echo "  PKG_CONFIG_PATH=$WEBKIT_PC_DIR pkg-config --cflags --libs webkit2gtk-4.1" >&2
      exit 1
    fi
    log "Private sysroot ready: $(PKG_CONFIG_PATH="$WEBKIT_PC_DIR" pkg-config --modversion webkit2gtk-4.1)"
  fi
else
  log "Non-Linux host: skipping the WebKitGTK sysroot step."
fi

# ---------------------------------------------------------------------------
# 4. Generated environment file and app icons
# ---------------------------------------------------------------------------
cat > "$DESKTOP_DIR/env.sh" <<ENVEOF
# Generated by setup.sh. Source this file before building: source desktop/env.sh
case ":\${PATH}:" in *":$HOME/.cargo/bin:"*) ;; *) export PATH="\$HOME/.cargo/bin:\$PATH" ;; esac
export HEARTH_SYSROOT="$SYSROOT"
export PKG_CONFIG_PATH="$WEBKIT_PC_DIR\${PKG_CONFIG_PATH:+:\$PKG_CONFIG_PATH}"
export LIBRARY_PATH="$SYSROOT/usr/lib/x86_64-linux-gnu\${LIBRARY_PATH:+:\$LIBRARY_PATH}"
unset PKG_CONFIG_SYSROOT_DIR
ENVEOF

log "Generating application icons from brand/hearth-icon-1024.png ..."
"$TAURI_CLI" icon ../brand/hearth-icon-1024.png -o src-tauri/icons >/dev/null

log "Environment ready."
cat <<'MSG'
Next:
  source desktop/env.sh
  cd desktop
  npm run build:linux        # release binary + .deb (no AppImage)
MSG
