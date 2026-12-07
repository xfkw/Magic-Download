#!/usr/bin/env bash
set -euo pipefail

# Prepare macOS binaries (yt-dlp_macos, ffmpeg, ffprobe, aria2c) and build/icon.icns
# Intended to run on macOS (e.g. GitHub Actions macos-14 / macos-13 runners or local Mac).

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="$ROOT_DIR/app/resources/app"
BIN_DIR="$APP_DIR/bin"
BUILD_DIR="$APP_DIR/build"
ARCH="${1:-$(uname -m)}"

mkdir -p "$BIN_DIR" "$BUILD_DIR"

# Remove Windows binaries in workspace before packaging Mac bundle (only in CI or --clean-win)
if [[ "${CLEAN_WIN_BINS:-0}" == "1" ]]; then
  rm -f "$BIN_DIR"/*.exe
  rm -rf "$BIN_DIR/yt-dlp"
fi

echo "==> Installing / downloading macOS tools for arch: $ARCH"

# 1) Official macOS universal binary of yt-dlp
curl -fsSL -o "$BIN_DIR/yt-dlp_macos" \
  "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_macos"
chmod +x "$BIN_DIR/yt-dlp_macos"

# 2) ffmpeg, ffprobe, aria2c via Homebrew if missing (standard on macOS CI / dev machines)
if command -v brew >/dev/null 2>&1; then
  for tool in ffmpeg aria2; do
    if ! brew list "$tool" >/dev/null 2>&1; then
      brew install "$tool"
    fi
  done
  FFMPEG_SRC="$(command -v ffmpeg || true)"
  FFPROBE_SRC="$(command -v ffprobe || true)"
  ARIA2_SRC="$(command -v aria2c || true)"
  [[ -n "$FFMPEG_SRC" ]]  && cp -f "$FFMPEG_SRC"  "$BIN_DIR/ffmpeg"  && chmod +x "$BIN_DIR/ffmpeg"
  [[ -n "$FFPROBE_SRC" ]] && cp -f "$FFPROBE_SRC" "$BIN_DIR/ffprobe" && chmod +x "$BIN_DIR/ffprobe"
  [[ -n "$ARIA2_SRC" ]]   && cp -f "$ARIA2_SRC"   "$BIN_DIR/aria2c"  && chmod +x "$BIN_DIR/aria2c"
else
  echo "Warning: Homebrew not found. Place macOS ffmpeg, ffprobe, and aria2c binaries into $BIN_DIR manually."
fi

# 3) Convert public/icon.png -> build/icon.icns using sips + iconutil
ICON_SRC="$APP_DIR/public/icon.png"
if [[ -f "$ICON_SRC" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_DIR="$BUILD_DIR/icon.iconset"
  rm -rf "$ICONSET_DIR"
  mkdir -p "$ICONSET_DIR"
  sips -z 16 16     "$ICON_SRC" --out "$ICONSET_DIR/icon_16x16.png"      >/dev/null
  sips -z 32 32     "$ICON_SRC" --out "$ICONSET_DIR/icon_16x16@2x.png"   >/dev/null
  sips -z 32 32     "$ICON_SRC" --out "$ICONSET_DIR/icon_32x32.png"      >/dev/null
  sips -z 64 64     "$ICON_SRC" --out "$ICONSET_DIR/icon_32x32@2x.png"   >/dev/null
  sips -z 128 128   "$ICON_SRC" --out "$ICONSET_DIR/icon_128x128.png"    >/dev/null
  sips -z 256 256   "$ICON_SRC" --out "$ICONSET_DIR/icon_128x128@2x.png" >/dev/null
  sips -z 256 256   "$ICON_SRC" --out "$ICONSET_DIR/icon_256x256.png"    >/dev/null
  sips -z 512 512   "$ICON_SRC" --out "$ICONSET_DIR/icon_256x256@2x.png" >/dev/null
  sips -z 512 512   "$ICON_SRC" --out "$ICONSET_DIR/icon_512x512.png"    >/dev/null
  sips -z 1024 1024 "$ICON_SRC" --out "$ICONSET_DIR/icon_512x512@2x.png" >/dev/null
  iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/icon.icns"
  rm -rf "$ICONSET_DIR"
  echo "==> Generated $BUILD_DIR/icon.icns"
fi

ls -lh "$BIN_DIR"
