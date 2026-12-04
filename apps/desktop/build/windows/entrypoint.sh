#!/usr/bin/env bash
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  printf '[desktop-builder] ERROR: 构建容器不能以 root 运行。\n' >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  set -- bash
fi

mkdir -p "$HOME" "$XDG_RUNTIME_DIR"
chmod 0700 "$HOME" "$XDG_RUNTIME_DIR"

Xvfb :99 -screen 0 1280x1024x24 -nolisten tcp >/tmp/rcoding-xvfb.log 2>&1 &
xvfb_pid="$!"

cleanup() {
  wineserver -k >/dev/null 2>&1 || true
  kill "$xvfb_pid" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

for _attempt in $(seq 1 100); do
  [ -S /tmp/.X11-unix/X99 ] && break
  sleep 0.1
done

if [ ! -S /tmp/.X11-unix/X99 ]; then
  printf '[desktop-builder] ERROR: Xvfb 启动失败。\n' >&2
  cat /tmp/rcoding-xvfb.log >&2 || true
  exit 1
fi

export DISPLAY=:99

# Electron Builder 会运行 NSIS 卸载器；为一次性前缀的磁盘尾延迟保留充足初始化窗口。
timeout "${RCODING_WINEBOOT_TIMEOUT_SECONDS:-240}" wineboot --init
wineserver -w

exec "$@"
