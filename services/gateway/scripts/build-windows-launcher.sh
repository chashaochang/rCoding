#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATEWAY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCE_DIR="$GATEWAY_DIR/native/windows-launcher"
RUNTIME_DIR="$GATEWAY_DIR/runtime"

if ! command -v go >/dev/null 2>&1; then
  echo "未找到 Go，无法构建 Windows 原生启动器。" >&2
  exit 1
fi

build_launcher() {
  local goarch="$1"
  local output_directory="$2"
  mkdir -p "$output_directory"
  (
    cd "$SOURCE_DIR"
    CGO_ENABLED=0 GOOS=windows GOARCH="$goarch" \
      go build \
      -trimpath \
      -ldflags="-s -w -H=windowsgui" \
      -o "$output_directory/rcoding-windows-launcher.exe" \
      .
  )
}

build_launcher "amd64" "$RUNTIME_DIR/windows-x64"
build_launcher "arm64" "$RUNTIME_DIR/windows-arm64"

node "$SCRIPT_DIR/verify-windows-launcher.mjs"
