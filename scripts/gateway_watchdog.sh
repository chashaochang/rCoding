#!/usr/bin/env bash
set -euo pipefail

# Gateway 看门狗是独立运维进程，不进入 Gateway 业务代码。
# systemd 负责保证看门狗常驻；看门狗只检查健康并调用现有服务脚本恢复 Gateway。

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="${RCODING_ROOT_DIR:-${RCODEX_ROOT_DIR:-$DEFAULT_ROOT_DIR}}"
GATEWAY_DIR="$ROOT_DIR/services/gateway"
GATEWAY_SERVICE_SCRIPT="${GATEWAY_WATCHDOG_GATEWAY_SERVICE_SCRIPT:-$SCRIPT_DIR/gateway_service.sh}"
GATEWAY_PID_FILE="${GATEWAY_WATCHDOG_GATEWAY_PID_FILE:-/tmp/remote_vibecoding_gateway.pid}"
RESTART_LOCK_DIR="${GATEWAY_WATCHDOG_RESTART_LOCK_DIR:-/tmp/remote_vibecoding_gateway_restart.lock}"
WATCHDOG_LOCK_FILE="${GATEWAY_WATCHDOG_LOCK_FILE:-/tmp/remote_vibecoding_gateway_watchdog.lock}"
PROC_ROOT="${GATEWAY_WATCHDOG_PROC_ROOT:-/proc}"

PORT="${GATEWAY_PORT:-8787}"
HEALTH_URL="${GATEWAY_WATCHDOG_HEALTH_URL:-http://127.0.0.1:${PORT}/healthz}"
UNIT_NAME="rcoding-gateway-watchdog.service"
LEGACY_UNIT_NAME="rcodex-gateway-watchdog.service"
USER_HOME="${HOME:-}"
if [ -z "$USER_HOME" ]; then
  USER_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
fi
if [ -z "$USER_HOME" ]; then
  USER_HOME="$PWD"
fi
SYSTEMD_USER_DIR="${GATEWAY_WATCHDOG_SYSTEMD_USER_DIR:-${XDG_CONFIG_HOME:-$USER_HOME/.config}/systemd/user}"
UNIT_PATH="$SYSTEMD_USER_DIR/$UNIT_NAME"
LEGACY_UNIT_PATH="$SYSTEMD_USER_DIR/$LEGACY_UNIT_NAME"
if [ ! -f "$UNIT_PATH" ] && [ -f "$LEGACY_UNIT_PATH" ] &&
  [ "${1:-}" != install ]; then
  UNIT_NAME="$LEGACY_UNIT_NAME"
  UNIT_PATH="$LEGACY_UNIT_PATH"
fi

log() {
  printf '[gateway-watchdog] %s %s\n' "$(date -Is)" "$*"
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    log "缺少命令: $1"
    exit 1
  fi
}

normalize_integer() {
  local name="$1"
  local raw_value="$2"
  local default_value="$3"
  local minimum="$4"
  local maximum="$5"

  if ! [[ "$raw_value" =~ ^[0-9]+$ ]] ||
    [ "$raw_value" -lt "$minimum" ] ||
    [ "$raw_value" -gt "$maximum" ]; then
    log "$name=$raw_value 无效，使用默认值 $default_value" >&2
    printf '%s\n' "$default_value"
    return
  fi
  printf '%s\n' "$raw_value"
}

CHECK_INTERVAL_SECONDS="$(normalize_integer \
  GATEWAY_WATCHDOG_CHECK_INTERVAL_SECONDS \
  "${GATEWAY_WATCHDOG_CHECK_INTERVAL_SECONDS:-15}" 15 1 3600)"
HEALTH_TIMEOUT_SECONDS="$(normalize_integer \
  GATEWAY_WATCHDOG_HEALTH_TIMEOUT_SECONDS \
  "${GATEWAY_WATCHDOG_HEALTH_TIMEOUT_SECONDS:-3}" 3 1 60)"
FAILURE_THRESHOLD="$(normalize_integer \
  GATEWAY_WATCHDOG_FAILURE_THRESHOLD \
  "${GATEWAY_WATCHDOG_FAILURE_THRESHOLD:-3}" 3 1 100)"
RECOVERY_COOLDOWN_SECONDS="$(normalize_integer \
  GATEWAY_WATCHDOG_RECOVERY_COOLDOWN_SECONDS \
  "${GATEWAY_WATCHDOG_RECOVERY_COOLDOWN_SECONDS:-60}" 60 1 3600)"
STOP_TIMEOUT_SECONDS="$(normalize_integer \
  GATEWAY_WATCHDOG_STOP_TIMEOUT_SECONDS \
  "${GATEWAY_WATCHDOG_STOP_TIMEOUT_SECONDS:-8}" 8 1 60)"
MAX_CHECKS="$(normalize_integer \
  GATEWAY_WATCHDOG_MAX_CHECKS \
  "${GATEWAY_WATCHDOG_MAX_CHECKS:-0}" 0 0 1000000)"
RESTART_LOCK_MAX_AGE_SECONDS="$(normalize_integer \
  GATEWAY_WATCHDOG_RESTART_LOCK_MAX_AGE_SECONDS \
  "${GATEWAY_WATCHDOG_RESTART_LOCK_MAX_AGE_SECONDS:-900}" 900 30 86400)"

usage() {
  cat <<'EOF'
用法:
  ./scripts/gateway_watchdog.sh <install|uninstall|start|stop|restart|status|logs|run>

说明:
  install    安装并启用 systemd user watchdog
  uninstall  停止并删除 watchdog，不停止 Gateway
  start      启动 watchdog
  stop       停止 watchdog，不停止 Gateway
  restart    重启 watchdog
  status     查看 watchdog systemd 状态
  logs       查看最近 100 行 watchdog 日志
  run        前台运行检查循环，供 systemd 调用
EOF
}

check_health() {
  curl -fsS --max-time "$HEALTH_TIMEOUT_SECONDS" "$HEALTH_URL" >/dev/null 2>&1
}

read_pid_file() {
  local pid=""
  if [ -f "$GATEWAY_PID_FILE" ]; then
    pid="$(sed -n '1p' "$GATEWAY_PID_FILE" 2>/dev/null || true)"
  fi
  if [[ "$pid" =~ ^[0-9]+$ ]]; then
    printf '%s\n' "$pid"
  fi
}

find_port_pid() {
  if ! command -v ss >/dev/null 2>&1; then
    return 0
  fi
  ss -ltnp "sport = :$PORT" 2>/dev/null |
    sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' |
    head -n 1
}

find_gateway_pid() {
  local pid
  pid="$(read_pid_file || true)"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    printf '%s\n' "$pid"
    return
  fi

  pid="$(find_port_pid || true)"
  if [ -n "$pid" ] && kill -0 "$pid" >/dev/null 2>&1; then
    printf '%s\n' "$pid"
  fi
}

is_expected_gateway_pid() {
  local pid="$1"
  local process_directory="$PROC_ROOT/$pid"
  if ! [[ "$pid" =~ ^[0-9]+$ ]] || [ ! -d "$process_directory" ]; then
    return 1
  fi

  local process_cwd command_line
  process_cwd="$(readlink -f "$process_directory/cwd" 2>/dev/null || true)"
  command_line="$(tr '\0' ' ' <"$process_directory/cmdline" 2>/dev/null || true)"
  if [ "$process_cwd" != "$GATEWAY_DIR" ]; then
    return 1
  fi
  case "$command_line" in
    *node*dist/index.js*) return 0 ;;
    *) return 1 ;;
  esac
}

restart_in_progress() {
  if [ ! -d "$RESTART_LOCK_DIR" ]; then
    return 1
  fi

  local now_epoch lock_epoch lock_age
  now_epoch="$(date +%s)"
  lock_epoch="$(stat -c %Y "$RESTART_LOCK_DIR" 2>/dev/null || printf '0')"
  lock_age=$((now_epoch - lock_epoch))
  if [ "$lock_age" -le "$RESTART_LOCK_MAX_AGE_SECONDS" ]; then
    return 0
  fi

  log "发现超过 ${RESTART_LOCK_MAX_AGE_SECONDS} 秒的旧重启锁，本轮忽略但不删除: $RESTART_LOCK_DIR"
  return 1
}

send_signal() {
  local signal_name="$1"
  local pid="$2"
  if [ "${GATEWAY_WATCHDOG_TEST_MODE:-false}" = true ] &&
    [ -n "${GATEWAY_WATCHDOG_SIGNAL_LOG_FILE:-}" ]; then
    printf '%s %s\n' "$signal_name" "$pid" >>"$GATEWAY_WATCHDOG_SIGNAL_LOG_FILE"
    return 0
  fi
  kill "-$signal_name" "$pid"
}

terminate_gateway_process() {
  local pid="$1"
  log "Gateway 健康检查持续失败，停止已校验进程 PID=$pid"
  send_signal TERM "$pid" >/dev/null 2>&1 || true

  local remaining="$STOP_TIMEOUT_SECONDS"
  while [ "$remaining" -gt 0 ]; do
    if ! kill -0 "$pid" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    remaining=$((remaining - 1))
  done

  if kill -0 "$pid" >/dev/null 2>&1; then
    log "Gateway PID=$pid 在 ${STOP_TIMEOUT_SECONDS} 秒内未退出，发送 SIGKILL"
    send_signal KILL "$pid" >/dev/null 2>&1 || true
  fi
}

recover_gateway() {
  local reason="$1"
  if restart_in_progress; then
    log "计划内 Gateway 重启正在执行，本轮不抢占恢复"
    return 2
  fi

  local pid
  pid="$(find_gateway_pid || true)"
  log "开始恢复 Gateway，原因=$reason${pid:+ PID=$pid}"
  if [ -n "$pid" ]; then
    if ! is_expected_gateway_pid "$pid"; then
      log "拒绝终止未通过身份校验的进程 PID=$pid"
      return 1
    fi
    terminate_gateway_process "$pid"
  fi

  if bash "$GATEWAY_SERVICE_SCRIPT" start; then
    log "Gateway 恢复命令执行成功"
    return 0
  fi

  log "Gateway 恢复命令执行失败"
  return 1
}

run_watchdog() {
  require_command bash
  require_command curl
  require_command flock

  mkdir -p "$(dirname "$WATCHDOG_LOCK_FILE")"
  exec 9>"$WATCHDOG_LOCK_FILE"
  if ! flock -n 9; then
    log "已有 watchdog 实例运行，当前实例退出"
    return 0
  fi

  local consecutive_failures=0
  local last_recovery_epoch=0
  local check_count=0
  log "watchdog 已启动，interval=${CHECK_INTERVAL_SECONDS}s timeout=${HEALTH_TIMEOUT_SECONDS}s threshold=$FAILURE_THRESHOLD cooldown=${RECOVERY_COOLDOWN_SECONDS}s"

  while true; do
    check_count=$((check_count + 1))
    if check_health; then
      if [ "$consecutive_failures" -gt 0 ]; then
        log "Gateway 健康已恢复，连续失败计数清零"
      fi
      consecutive_failures=0
    else
      consecutive_failures=$((consecutive_failures + 1))
      log "Gateway 健康检查失败 ${consecutive_failures}/${FAILURE_THRESHOLD}"
      if [ "$consecutive_failures" -ge "$FAILURE_THRESHOLD" ]; then
        local now_epoch elapsed
        now_epoch="$(date +%s)"
        elapsed=$((now_epoch - last_recovery_epoch))
        if [ "$last_recovery_epoch" -gt 0 ] &&
          [ "$elapsed" -lt "$RECOVERY_COOLDOWN_SECONDS" ]; then
          log "恢复冷却中，剩余 $((RECOVERY_COOLDOWN_SECONDS - elapsed)) 秒"
        else
          local recovery_result=0
          recover_gateway "health_check_failed" || recovery_result=$?
          if [ "$recovery_result" -ne 2 ]; then
            last_recovery_epoch="$now_epoch"
          fi
        fi
        consecutive_failures=0
      fi
    fi

    if [ "$MAX_CHECKS" -gt 0 ] && [ "$check_count" -ge "$MAX_CHECKS" ]; then
      log "已完成测试限定的 ${MAX_CHECKS} 次检查，退出"
      return 0
    fi
    sleep "$CHECK_INTERVAL_SECONDS"
  done
}

render_systemd_unit() {
  local watchdog_path bash_path
  watchdog_path="$(readlink -f "$0")"
  bash_path="$(command -v bash)"
  case "$ROOT_DIR$watchdog_path$bash_path" in
    *$'\n'*|*$'\r'*|*' '*|*$'\t'*)
      log "systemd unit 路径不能包含空白字符"
      return 1
      ;;
  esac

  cat <<EOF
[Unit]
Description=rCoding Gateway watchdog
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$ROOT_DIR
ExecStart=$bash_path $watchdog_path run
Restart=always
RestartSec=5
Environment=PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

[Install]
WantedBy=default.target
EOF
}

install_watchdog() {
  require_command systemctl
  require_command loginctl
  mkdir -p "$SYSTEMD_USER_DIR"
  if [ -f "$LEGACY_UNIT_PATH" ]; then
    systemctl --user disable --now "$LEGACY_UNIT_NAME"
    rm -f "$LEGACY_UNIT_PATH"
  fi

  local temporary_unit="$UNIT_PATH.tmp.$$"
  render_systemd_unit >"$temporary_unit"
  mv "$temporary_unit" "$UNIT_PATH"
  systemctl --user daemon-reload
  systemctl --user enable --now "$UNIT_NAME"

  local user_name linger_state
  user_name="$(id -un)"
  linger_state="$(loginctl show-user "$user_name" -p Linger --value 2>/dev/null || true)"
  if [ "$linger_state" = yes ]; then
    log "watchdog 已安装并启动，user linger 已启用，服务器重启后会自动运行"
  else
    log "watchdog 已安装并启动，但 user linger 未启用"
    log "请执行: loginctl enable-linger $user_name"
  fi
}

uninstall_watchdog() {
  require_command systemctl
  systemctl --user disable --now "$UNIT_NAME" >/dev/null 2>&1 || true
  rm -f "$UNIT_PATH"
  systemctl --user daemon-reload
  log "watchdog 已卸载；Gateway 未停止"
}

systemd_action() {
  local action="$1"
  require_command systemctl
  systemctl --user "$action" "$UNIT_NAME"
}

main() {
  local command="${1:-}"
  case "$command" in
    install) install_watchdog ;;
    uninstall) uninstall_watchdog ;;
    start|stop|restart) systemd_action "$command" ;;
    status) systemd_action status ;;
    logs)
      require_command journalctl
      journalctl --user -u "$UNIT_NAME" -n 100 --no-pager
      ;;
    run) run_watchdog ;;
    *)
      usage
      exit 1
      ;;
  esac
}

main "$@"
