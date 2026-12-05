#!/usr/bin/env bash
set -euo pipefail

# 这个脚本用于把 Linux 网关以前台构建、后台常驻的方式跑起来。
# 设计目标：
# 1. 不依赖交互式终端
# 2. 适合 Cloudflare Tunnel 这类长期映射场景
# 3. 提供 start / stop / restart / status / logs 这几个最小运维动作

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
DEFAULT_ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="${RCODING_ROOT_DIR:-${RCODEX_ROOT_DIR:-$DEFAULT_ROOT_DIR}}"
GATEWAY_DIR="$ROOT_DIR/services/gateway"
PID_FILE="${GATEWAY_PID_FILE:-/tmp/remote_vibecoding_gateway.pid}"
LOG_FILE="${GATEWAY_LOG_FILE:-/tmp/remote_vibecoding_gateway.log}"
RESTART_LOG_FILE="${GATEWAY_RESTART_LOG_FILE:-/tmp/remote_vibecoding_gateway_restart.log}"
RESTART_LOCK_DIR="${GATEWAY_RESTART_LOCK_DIR:-/tmp/remote_vibecoding_gateway_restart.lock}"
RESTART_ACK_TIMEOUT_SECONDS="${GATEWAY_RESTART_ACK_TIMEOUT_SECONDS:-10}"
USER_HOME="${HOME:-}"
if [ -z "$USER_HOME" ]; then
  USER_HOME="$(getent passwd "$(id -u)" 2>/dev/null | cut -d: -f6 || true)"
fi
if [ -z "$USER_HOME" ]; then
  USER_HOME="$PWD"
fi
export HOME="${HOME:-$USER_HOME}"

# 源码目录启动也必须复用持久配置，否则每次重启都会生成新的临时密码和 Token。
GATEWAY_CONFIG_DIR="${RCODING_GATEWAY_CONFIG_DIR:-${RCODEX_GATEWAY_CONFIG_DIR:-$USER_HOME/.rcoding/gateway}}"
GATEWAY_ENV_FILE="${RCODING_GATEWAY_ENV:-${RCODEX_GATEWAY_ENV:-$GATEWAY_CONFIG_DIR/gateway.env}}"
if [ ! -f "$GATEWAY_ENV_FILE" ] &&
  [ "$GATEWAY_ENV_FILE" = "$USER_HOME/.rcoding/gateway/gateway.env" ] &&
  [ -f "$USER_HOME/.rcodex/gateway/gateway.env" ]; then
  GATEWAY_ENV_FILE="$USER_HOME/.rcodex/gateway/gateway.env"
fi
export RCODING_GATEWAY_ENV="$GATEWAY_ENV_FILE"
if [ -f "$GATEWAY_ENV_FILE" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$GATEWAY_ENV_FILE"
  set +a
fi

PORT="${GATEWAY_PORT:-8787}"
HEALTH_URL="http://127.0.0.1:${PORT}/healthz"
export CODEX_APP_SERVER_PORT="${CODEX_APP_SERVER_PORT:-8899}"

# 正式网关默认同时启用 Codex 与 Claude Code 两种 provider。
# Codex 由 Gateway npm 依赖提供；Claude Code 读取宿主机登录态和私有 provider 环境。
export GATEWAY_ENABLE_CLAUDE_CODE="${GATEWAY_ENABLE_CLAUDE_CODE:-true}"
export CLAUDE_HOME="${CLAUDE_HOME:-$USER_HOME/.claude}"
export CLAUDE_COMMAND="${CLAUDE_COMMAND:-claude}"
export CLAUDE_DEFAULT_MODEL="${CLAUDE_DEFAULT_MODEL:-claude-sonnet-4-6}"
export CLAUDE_AVAILABLE_MODELS="${CLAUDE_AVAILABLE_MODELS:-claude-fable-5 claude-opus-4-8 claude-opus-4-7 claude-opus-4-6 claude-sonnet-4-6}"
export CLAUDE_PERMISSION_MODE="${CLAUDE_PERMISSION_MODE:-default}"
export CLAUDE_AUTO_APPROVE="${CLAUDE_AUTO_APPROVE:-false}"

# API Key、Base URL 等敏感配置只允许放在用户目录，避免误提交到仓库。
PRIVATE_PROVIDER_ENV="${CLAUDE_PROVIDER_ENV:-$CLAUDE_HOME/rcoding-provider.env}"
if [ ! -f "$PRIVATE_PROVIDER_ENV" ] &&
  [ -z "${CLAUDE_PROVIDER_ENV:-}" ] &&
  [ -f "$CLAUDE_HOME/rcodex-provider.env" ]; then
  PRIVATE_PROVIDER_ENV="$CLAUDE_HOME/rcodex-provider.env"
fi
if [ -f "$PRIVATE_PROVIDER_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$PRIVATE_PROVIDER_ENV"
  set +a
fi

usage() {
  cat <<'EOF'
用法:
  ./scripts/gateway_service.sh <start|stop|restart|status|logs>

说明:
  start    构建并后台启动网关
  stop     停止后台网关
  restart  构建成功后直接重启，不等待活动会话
  status   查看后台网关状态
  logs     查看后台网关日志
EOF
}

log() {
  printf '[gateway-service] %s\n' "$*"
}

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    log "未找到命令: $1"
    exit 1
  fi
}

ensure_gateway_dependencies() {
  local marker="$GATEWAY_DIR/node_modules/.package-lock.json"

  if [ ! -d "$GATEWAY_DIR/node_modules" ] ||
    [ ! -f "$marker" ] ||
    [ "$GATEWAY_DIR/package.json" -nt "$marker" ] ||
    [ "$GATEWAY_DIR/package-lock.json" -nt "$marker" ]; then
    log "同步网关依赖"
    (cd "$GATEWAY_DIR" && npm install)
  fi
}

build_gateway() {
  require_command npm
  require_command node

  ensure_gateway_dependencies
  log "开始构建网关"
  (cd "$GATEWAY_DIR" && npm run build)
}

read_pid() {
  if [ -f "$PID_FILE" ]; then
    cat "$PID_FILE"
  fi
}

find_port_pid() {
  local match
  match="$(ss -ltnp 2>/dev/null | rg ":${PORT}\\b" | head -n 1 || true)"

  if [ -z "$match" ]; then
    return 1
  fi

  printf '%s\n' "$match" | sed -n 's/.*pid=\([0-9]\+\).*/\1/p' | head -n 1
}

find_codex_app_server_pids() {
  local listen_url="ws://127.0.0.1:${CODEX_APP_SERVER_PORT}"

  ps -eo pid=,cmd= | awk -v listen_url="$listen_url" '
    index($0, "codex app-server") > 0 &&
    index($0, listen_url) > 0 &&
    index($0, "awk") == 0 {
      print $1
    }
  '
}

stop_codex_app_server() {
  local pids
  pids="$(find_codex_app_server_pids || true)"

  if [ -z "$pids" ]; then
    return 0
  fi

  log "停止 Codex app-server，PID=$(printf '%s' "$pids" | tr '\n' ' ')"
  printf '%s\n' "$pids" | xargs -r kill

  for _ in 1 2 3 4 5; do
    pids="$(find_codex_app_server_pids || true)"
    if [ -z "$pids" ]; then
      return 0
    fi
    sleep 1
  done

  log "Codex app-server 正常停止超时，发送 SIGKILL"
  printf '%s\n' "$pids" | xargs -r kill -9
}

wait_for_port_release() {
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    if ! ss -ltnp 2>/dev/null | rg -q ":${PORT}\\b"; then
      return 0
    fi
    sleep 1
  done

  return 1
}

wait_for_health_ready() {
  require_command curl

  # 网关恢复历史会话、启动 runtime client 和读取版本清单时偶尔会超过 10 秒。
  # 发布脚本依赖这里判断重启成功，因此给正式发版留足启动窗口，避免服务已就绪但脚本误报失败。
  for _ in $(seq 1 30); do
    if curl -fsS "$HEALTH_URL" >/dev/null 2>&1; then
      return 0
    fi

    local pid
    pid="$(read_pid)"
    if [ -n "${pid:-}" ] && ! kill -0 "$pid" >/dev/null 2>&1; then
      return 1
    fi

    sleep 1
  done

  return 1
}

is_process_alive() {
  local pid="$1"
  kill -0 "$pid" >/dev/null 2>&1
}

is_health_ready_once() {
  curl -fsS "$HEALTH_URL" >/dev/null 2>&1
}

wait_for_started_gateway() {
  require_command curl

  # 端口 PID 与健康接口都属于真实启动条件，避免固定 5 秒窗口在负载高时误报失败。
  for _ in $(seq 1 30); do
    local started_pid
    started_pid="$(find_port_pid || true)"
    if [ -n "${started_pid:-}" ]; then
      if ! is_process_alive "$started_pid"; then
        return 1
      fi
      echo "$started_pid" >"$PID_FILE"
      if is_health_ready_once; then
        return 0
      fi
    fi
    sleep 1
  done

  return 1
}

normalize_restart_timeout() {
  local value="$1"
  local fallback="$2"
  local maximum="$3"

  if ! [[ "$value" =~ ^[0-9]+$ ]] || [ "$value" -lt 1 ]; then
    value="$fallback"
  fi
  if [ "$value" -gt "$maximum" ]; then
    value="$maximum"
  fi
  printf '%s\n' "$value"
}

is_running() {
  local pid
  pid="$(read_pid)"

  if [ -z "${pid:-}" ]; then
    # 启动进程可能已经监听端口，但 PID 文件尚未来得及写入。
    # 这里主动认领端口上的 node 进程，避免 restart 后服务已可用却被误判为失败。
    pid="$(find_port_pid || true)"
    if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1; then
      echo "$pid" >"$PID_FILE"
      return 0
    fi

    return 1
  fi

  if kill -0 "$pid" >/dev/null 2>&1; then
    return 0
  fi

  rm -f "$PID_FILE"

  pid="$(find_port_pid || true)"
  if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1; then
    echo "$pid" >"$PID_FILE"
    return 0
  fi

  return 1
}

start_gateway() {
  require_command npm
  require_command node
  require_command setsid
  local skip_build="${1:-false}"

  if [ ! -f "$GATEWAY_ENV_FILE" ]; then
    log "缺少持久配置: $GATEWAY_ENV_FILE"
    log "为避免生成临时登录凭证，已拒绝启动"
    exit 1
  fi

  if is_running; then
    log "网关已在运行，PID=$(read_pid)"
    return 0
  fi

  if ! wait_for_port_release; then
    log "端口 ${PORT} 仍未完全释放，稍后重试"
    exit 1
  fi

  local port_pid
  port_pid="$(find_port_pid || true)"
  if [ -n "${port_pid:-}" ]; then
    echo "$port_pid" >"$PID_FILE"
    log "检测到端口 ${PORT} 已被占用，已认领现有进程 PID=$port_pid"
    return 0
  fi

  if [ "$skip_build" != true ]; then
    build_gateway
  fi

  if ! wait_for_port_release; then
    log "端口 ${PORT} 在构建完成后仍未释放，稍后重试"
    exit 1
  fi

  log "后台启动网关"
  printf '\n[gateway-service] ===== start %s =====\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >>"$LOG_FILE"
  (
    cd "$GATEWAY_DIR"
    # 使用 setsid + /dev/null 彻底脱离当前终端和父 shell，
    # 避免 Codex 会话结束时后台网关被连带影响。
    setsid -f sh -c "exec node dist/index.js </dev/null >>\"$LOG_FILE\" 2>&1"
  )

  if wait_for_started_gateway; then
    log "网关启动成功，PID=$(read_pid)"
    log "日志文件: $LOG_FILE"
    return 0
  fi

  log "网关启动失败，请查看日志: $LOG_FILE"
  exit 1
}

stop_gateway() {
  local pid
  pid="$(read_pid)"

  if [ -z "${pid:-}" ]; then
    pid="$(find_port_pid || true)"
    if [ -z "${pid:-}" ]; then
      log "网关未运行"
      stop_codex_app_server
      return 0
    fi
  fi

  if kill -0 "$pid" >/dev/null 2>&1; then
    log "停止网关，PID=$pid"
    kill "$pid"

    for _ in 1 2 3 4 5; do
      if ! kill -0 "$pid" >/dev/null 2>&1; then
        rm -f "$PID_FILE"
        if ! wait_for_port_release; then
          log "端口 ${PORT} 未及时释放，请检查残留进程"
          exit 1
        fi
        stop_codex_app_server
        log "网关已停止"
        return 0
      fi
      sleep 1
    done

    log "正常停止超时，发送 SIGKILL"
    kill -9 "$pid" >/dev/null 2>&1 || true
    rm -f "$PID_FILE"
    if ! wait_for_port_release; then
      log "端口 ${PORT} 未及时释放，请检查残留进程"
      exit 1
    fi
    stop_codex_app_server
    log "网关已强制停止"
    return 0
  fi

  rm -f "$PID_FILE"
  log "PID 文件存在，但进程已不存在"
  stop_codex_app_server
}

write_restart_status() {
  local status_file="${RCODING_RESTART_STATUS_FILE:-}"
  local status="$1"

  if [ -n "$status_file" ]; then
    printf '%s\n' "$status" >"$status_file"
  fi
}

write_restart_ack() {
  local ack_file="${RCODING_RESTART_ACK_FILE:-}"
  local status="$1"

  if [ -n "$ack_file" ]; then
    printf '%s\n' "$status" >"$ack_file"
  fi
}

restart_gateway_worker() {
  # EXIT trap 可能在函数调用栈已经展开后执行，因此生命周期状态不能使用局部变量。
  # worker 运行在独立进程中，这些全局状态不会污染调用方环境。
  RESTART_WORKER_NEEDS_RECOVERY=false
  RESTART_WORKER_COMPLETED=false
  RESTART_WORKER_LOCK_ACQUIRED=false
  RESTART_WORKER_FAILURE_STATUS=""

  recover_interrupted_restart() {
    local exit_code=$?
    if [ "$#" -gt 0 ]; then
      exit_code="$1"
    fi

    trap - EXIT HUP INT QUIT TERM
    if [ "$RESTART_WORKER_NEEDS_RECOVERY" = true ] && [ "$RESTART_WORKER_COMPLETED" != true ]; then
      if is_running && wait_for_health_ready; then
        log "重启流程中断，但网关仍在运行，PID=$(read_pid)"
        exit_code=0
      else
        log "重启流程中断或异常退出，尝试恢复启动网关"
        stop_codex_app_server
        # start_gateway 会用 exit 报告失败；放入子 shell，避免跳过外层 trap 的状态写入和锁清理。
        if ! (start_gateway true); then
          log "恢复启动失败，请执行 ./scripts/gateway_service.sh start，并查看日志: $LOG_FILE"
        elif wait_for_health_ready; then
          exit_code=0
        fi
      fi
    fi

    if [ -n "$RESTART_WORKER_FAILURE_STATUS" ]; then
      write_restart_status "$RESTART_WORKER_FAILURE_STATUS"
    elif [ "$exit_code" -eq 0 ]; then
      write_restart_status ok
    else
      write_restart_status "failed:$exit_code"
    fi
    if [ "$RESTART_WORKER_LOCK_ACQUIRED" = true ]; then
      rmdir "$RESTART_LOCK_DIR" 2>/dev/null || true
    fi
    exit "$exit_code"
  }

  trap recover_interrupted_restart EXIT
  trap 'recover_interrupted_restart 129' HUP
  trap 'recover_interrupted_restart 130' INT
  trap 'recover_interrupted_restart 131' QUIT
  trap 'recover_interrupted_restart 143' TERM

  if ! mkdir "$RESTART_LOCK_DIR" 2>/dev/null; then
    log "已有 Gateway 重启任务在执行，跳过本次重复请求"
    # EXIT trap 统一写最终状态，保留锁冲突原因，且不清理其他 worker 持有的锁。
    RESTART_WORKER_FAILURE_STATUS="failed:locked"
    write_restart_ack failed:locked
    write_restart_status failed:locked
    exit 1
  fi
  RESTART_WORKER_LOCK_ACQUIRED=true
  write_restart_ack accepted

  # 先完成构建校验，再停止旧进程。否则依赖缺失或 TypeScript 错误会把可用服务停掉。
  build_gateway
  # 人工重启允许中断活动会话；独立 worker 不依赖当前 turn 结束或诊断接口可用。
  log "构建完成，立即切换 Gateway（不等待活动会话）"
  # 从这里开始旧进程可能被停止；任何中断或异常退出都必须尽力恢复服务。
  RESTART_WORKER_NEEDS_RECOVERY=true
  stop_gateway
  start_gateway true
  RESTART_WORKER_COMPLETED=true
  RESTART_WORKER_NEEDS_RECOVERY=false
  trap - EXIT HUP INT QUIT TERM
  write_restart_status ok
  rmdir "$RESTART_LOCK_DIR" 2>/dev/null || true
}

launch_restart_worker() {
  local ack_file="$1"
  local status_file="$2"

  setsid -f env \
    RCODING_ROOT_DIR="$ROOT_DIR" \
    GATEWAY_PID_FILE="$PID_FILE" \
    GATEWAY_LOG_FILE="$LOG_FILE" \
    GATEWAY_RESTART_LOG_FILE="$RESTART_LOG_FILE" \
    GATEWAY_RESTART_LOCK_DIR="$RESTART_LOCK_DIR" \
    GATEWAY_PORT="$PORT" \
    CODEX_APP_SERVER_PORT="$CODEX_APP_SERVER_PORT" \
    RCODING_RESTART_ACK_FILE="$ack_file" \
    RCODING_RESTART_STATUS_FILE="$status_file" \
    bash "$0" restart-worker >>"$RESTART_LOG_FILE" 2>&1
}

restart_gateway() {
  require_command bash
  require_command setsid

  local status_file ack_file
  status_file="/tmp/remote_vibecoding_gateway_restart_$$_$(date +%s).status"
  ack_file="${status_file%.status}.ack"
  rm -f "$status_file" "$ack_file"

  log "提交独立 Gateway 重启任务（不等待活动会话）"
  {
    printf '\n[gateway-service] ===== restart-worker %s =====\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  } >>"$RESTART_LOG_FILE"

  # rCoding/Codex 执行前台 restart 时可能在停旧进程后中断命令。
  # 先用 setsid 派生独立 worker，确保真正的停旧启新不受当前会话生命周期影响。
  launch_restart_worker "$ack_file" "$status_file"

  local ack_timeout
  ack_timeout="$(normalize_restart_timeout "$RESTART_ACK_TIMEOUT_SECONDS" 10 60)"
  local ack_received=false
  for _ in $(seq 1 "$ack_timeout"); do
    if [ -f "$ack_file" ]; then
      local ack_status
      ack_status="$(cat "$ack_file")"
      rm -f "$ack_file"
      if [ "$ack_status" != accepted ]; then
        log "独立重启任务未接单: $ack_status"
        return 1
      fi
      ack_received=true
      break
    fi
    sleep 1
  done

  if [ -f "$ack_file" ]; then
    rm -f "$ack_file"
  elif [ "$ack_received" != true ] && [ ! -f "$status_file" ]; then
    log "独立重启任务未在 ${ack_timeout} 秒内接单"
    return 1
  fi

  # 保留原默认构建/切换等待预算，只等 worker 结果，不再随会话排空配置变化。
  local completion_timeout=210
  for _ in $(seq 1 "$completion_timeout"); do
    if [ -f "$status_file" ]; then
      local status
      status="$(cat "$status_file")"
      rm -f "$status_file"
      if [ "$status" = ok ]; then
        log "独立重启任务完成，PID=$(read_pid)"
        return 0
      fi
      log "独立重启任务失败: $status"
      log "重启日志: $RESTART_LOG_FILE"
      return 1
    fi
    sleep 1
  done

  rm -f "$status_file"
  # 构建阶段旧服务仍可能健康；只有 worker 的最终 ok 才能证明重启已完成。
  log "独立重启任务在 ${completion_timeout} 秒内未完成，调用方超时但不会取消 worker"
  log "重启日志: $RESTART_LOG_FILE"
  return 1
}

show_status() {
  if is_running; then
    log "运行中，PID=$(read_pid)，端口=${PORT}"
    return 0
  fi

  log "未运行"
}

show_logs() {
  if [ ! -f "$LOG_FILE" ]; then
    log "日志文件不存在: $LOG_FILE"
    return 0
  fi

  tail -n 80 "$LOG_FILE"
}

main() {
  local action="${1:-}"

  case "$action" in
    start)
      start_gateway
      ;;
    stop)
      stop_gateway
      ;;
    restart)
      restart_gateway
      ;;
    restart-worker)
      restart_gateway_worker
      ;;
    status)
      show_status
      ;;
    logs)
      show_logs
      ;;
    -h|--help|help)
      usage
      ;;
    *)
      log "未知动作: ${action:-<empty>}"
      usage
      exit 1
      ;;
  esac
}

if [ "${RCODING_GATEWAY_SERVICE_LIBRARY_ONLY:-false}" != true ]; then
  main "$@"
fi
