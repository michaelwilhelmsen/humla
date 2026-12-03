#!/usr/bin/env bash
# Build the Swift audio-capture sidecar and place it where Tauri expects.
# Skips the rebuild when nothing in audio-capture/ has changed — re-signing
# the binary on every dev launch invalidates the macOS TCC entry, forcing
# the user to re-grant Screen Recording / Microphone access each rebuild.
# Override the cache with FORCE_SIDECAR_REBUILD=1.
#
# Signs with the Developer ID identity from src-tauri/tauri.conf.json
# (single source of truth) + hardened runtime + sidecar.entitlements.
# Falls back to ad-hoc signing if the identity is missing from Keychain
# (e.g. on a machine without the cert installed).
set -euo pipefail

cd "$(dirname "$0")/.."

ARCH=$(uname -m)
case "$ARCH" in
  arm64)  TRIPLE="aarch64-apple-darwin" ;;
  x86_64) TRIPLE="x86_64-apple-darwin" ;;
  *) echo "unsupported arch $ARCH"; exit 1 ;;
esac

mkdir -p src-tauri/binaries
DEST="src-tauri/binaries/audio-capture-$TRIPLE"
STAMP="src-tauri/binaries/.audio-capture-$TRIPLE.stamp"
ENTITLEMENTS="src-tauri/sidecar.entitlements"

# Pull the Developer ID from tauri.conf.json so we have one source of truth.
IDENTITY=$(node -e "
  const c = require('./src-tauri/tauri.conf.json');
  process.stdout.write((c.bundle && c.bundle.macOS && c.bundle.macOS.signingIdentity) || '');
")

# Source hash includes the entitlements + signing identity so changes to
# either invalidate the cache and force a re-sign.
SRC_HASH=$(
  {
    find audio-capture/Sources audio-capture/Package.swift -type f \
      \( -name '*.swift' -o -name 'Package.swift' -o -name '*.h' -o -name '*.modulemap' \) -print0 \
      | sort -z \
      | xargs -0 shasum -a 256
    # The live echo canceller linked into it (echo-live wraps echo-probe).
    find src-tauri/crates/echo-live src-tauri/crates/echo-probe -type f \
      \( -name '*.rs' -o -name 'Cargo.toml' \) -not -path '*/target/*' -print0 \
      | sort -z \
      | xargs -0 shasum -a 256
    [[ -f "audio-capture/Info.plist" ]] && shasum -a 256 audio-capture/Info.plist
    [[ -f "$ENTITLEMENTS" ]] && shasum -a 256 "$ENTITLEMENTS"
    echo "identity:$IDENTITY"
  } | shasum -a 256 | awk '{print $1}'
)

FORCE="${FORCE_SIDECAR_REBUILD:-0}"
if [[ "$FORCE" != "1" && -f "$DEST" && -f "$STAMP" && "$(cat "$STAMP")" == "$SRC_HASH" ]]; then
  echo "sidecar unchanged, skipping rebuild ($DEST)"
  exit 0
fi

# Package.swift links the static library from audio-capture/.build/echo-live.
# Its own target dir, so the deployment target doesn't rebuild the app's crates.
ECHO_TARGET="src-tauri/target/echo-live"
MACOSX_DEPLOYMENT_TARGET=13.0 cargo build --release -p echo-live \
  --manifest-path src-tauri/Cargo.toml --target-dir "$ECHO_TARGET"
mkdir -p audio-capture/.build/echo-live
cp "$ECHO_TARGET/release/libhumla_echo_live.a" audio-capture/.build/echo-live/
# SwiftPM doesn't track the library, so a change there alone wouldn't relink.
rm -f audio-capture/.build/release/audio-capture

(
  cd audio-capture
  swift build -c release
)

cp audio-capture/.build/release/audio-capture "$DEST"
chmod +x "$DEST"

xattr -cr "$DEST" || true

if [[ -n "$IDENTITY" ]] && security find-identity -v -p codesigning | grep -qF "$IDENTITY"; then
  echo "signing sidecar with: $IDENTITY"
  codesign --force --options runtime \
    --sign "$IDENTITY" \
    --entitlements "$ENTITLEMENTS" \
    --timestamp \
    "$DEST"
else
  echo "warning: Developer ID identity not in Keychain, falling back to ad-hoc signing"
  codesign --force --sign - "$DEST"
fi

echo "$SRC_HASH" > "$STAMP"
echo "built: $DEST"
