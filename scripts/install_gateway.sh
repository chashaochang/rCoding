#!/bin/sh
set -eu

DEFAULT_NODE_VERSION="22.23.1"
INSTALL_TMP=""
INSTALL_TOTAL_STEPS=7
CURRENT_STEP_NUMBER=""
CURRENT_STEP_LABEL=""

show_banner() {
  printf '%s\n' '================================================'
  printf '%s\n' '                 rCoding Gateway'
  printf '%s\n' '            Install | Setup | Start'
  printf '%s\n' '================================================'
}

step_start() {
  CURRENT_STEP_NUMBER="$1"
  CURRENT_STEP_LABEL="$2"
  printf '\n[%s/%s] %s\n' "$CURRENT_STEP_NUMBER" "$INSTALL_TOTAL_STEPS" "$CURRENT_STEP_LABEL"
}

step_ok() {
  detail="$1"
  printf '[%s/%s] 正常：%s\n' "$CURRENT_STEP_NUMBER" "$INSTALL_TOTAL_STEPS" "$detail"
  CURRENT_STEP_NUMBER=""
  CURRENT_STEP_LABEL=""
}

step_error() {
  if [ -n "$CURRENT_STEP_NUMBER" ]; then
    printf '[%s/%s] 异常：%s\n' "$CURRENT_STEP_NUMBER" "$INSTALL_TOTAL_STEPS" "$CURRENT_STEP_LABEL" >&2
    CURRENT_STEP_NUMBER=""
    CURRENT_STEP_LABEL=""
  fi
}

log() {
  printf '[rcoding-install] %s\n' "$*"
}

fail() {
  step_error
  printf '[rcoding-install] ERROR: %s\n' "$*" >&2
  exit 1
}

show_linux_service_diagnostics() {
  log "systemd 用户服务状态："
  systemctl --user status rcoding-gateway.service --no-pager || true
  if command -v journalctl >/dev/null 2>&1; then
    log "Gateway 最近 80 行日志："
    journalctl --user -u rcoding-gateway.service -n 80 --no-pager || true
  fi
}

show_openharmony_service_diagnostics() {
  data_dir="${GATEWAY_DATA_DIR:-${RCODING_GATEWAY_DATA_DIR:-$HOME/.rcoding/gateway/data}}"
  service_log="$data_dir/logs/service.log"
  if [ -f "$service_log" ]; then
    log "Gateway service.log 最近 80 行："
    tail -n 80 "$service_log" || true
  else
    log "未找到 Gateway 服务日志：$service_log"
  fi
}

run_gateway_service_action() {
  platform="$1"
  gateway_bin="$2"
  action="$3"

  if "$gateway_bin" service "$action"; then
    return
  fi

  if [ "$platform" = "linux" ]; then
    show_linux_service_diagnostics
  fi
  if [ "$platform" = "openharmony" ]; then
    show_openharmony_service_diagnostics
  fi
  fail "Gateway 后台服务 $action 失败"
}

run_gateway_service_step() {
  platform="$1"
  gateway_bin="$2"
  step_number="$3"
  step_label="$4"
  action="$5"

  step_start "$step_number" "$step_label"
  run_gateway_service_action "$platform" "$gateway_bin" "$action"
  step_ok "后台服务 $action 已完成"
}

gateway_env_path() {
  if [ -n "${RCODING_GATEWAY_ENV:-}" ]; then
    printf '%s\n' "$RCODING_GATEWAY_ENV"
    return
  fi
  config_dir="${RCODING_GATEWAY_CONFIG_DIR:-${RCODEX_GATEWAY_CONFIG_DIR:-$HOME/.rcoding/gateway}}"
  printf '%s\n' "$config_dir/gateway.env"
}

gateway_env_value() {
  env_file="$1"
  env_key="$2"
  [ -f "$env_file" ] || return 1
  sed -n "s/^${env_key}=//p" "$env_file" | head -n 1
}

normalize_platform() {
  case "$1" in
    Linux) printf '%s\n' "linux" ;;
    Darwin) printf '%s\n' "darwin" ;;
    HarmonyOS|OpenHarmony) printf '%s\n' "openharmony" ;;
    *) return 1 ;;
  esac
}

assert_not_root() {
  current_uid="$(id -u 2>/dev/null || true)"
  if [ -n "$current_uid" ]; then
    [ "$current_uid" -ne 0 ] || fail "Run this installer as the normal user, not root"
    return 0
  fi
  [ "${EUID:-x}" != "0" ] || fail "Run this installer as the normal user, not root"
  current_name="$(whoami 2>/dev/null || logname 2>/dev/null || true)"
  [ "$current_name" != "root" ] || fail "Run this installer as the normal user, not root"
}

ensure_openharmony_system_node() {
  if [ "$1" = "openharmony" ] && [ "$2" -eq 0 ]; then
    fail "OpenHarmony 需要系统自带的 Node.js 22.13.0 或更高版本，请先通过应用市场或 HNP 安装 Node.js，再重新运行本脚本"
  fi
}

normalize_arch() {
  case "$1" in
    x86_64|amd64) printf '%s\n' "x64" ;;
    arm64|aarch64) printf '%s\n' "arm64" ;;
    *) return 1 ;;
  esac
}

node_major() {
  printf '%s' "$1" | sed -n 's/^v\{0,1\}\([0-9][0-9]*\).*/\1/p'
}

glibc_version() {
  if command -v getconf >/dev/null 2>&1; then
    getconf GNU_LIBC_VERSION 2>/dev/null | sed -n 's/^glibc[[:space:]]\{1,\}\([0-9][0-9.]*\)$/\1/p'
    return
  fi
  if command -v ldd >/dev/null 2>&1; then
    ldd --version 2>&1 | sed -n '1s/.* \([0-9][0-9.]*\)$/\1/p'
  fi
}

version_at_least() {
  awk -v actual="$1" -v required="$2" 'BEGIN {
    split(actual, a, ".")
    split(required, r, ".")
    for (i = 1; i <= 3; i++) {
      av = (a[i] == "" ? 0 : a[i]) + 0
      rv = (r[i] == "" ? 0 : r[i]) + 0
      if (av > rv) exit 0
      if (av < rv) exit 1
    }
    exit 0
  }'
}

ensure_official_node_compatible() {
  platform="$1"
  [ "$platform" = "linux" ] || return 0

  detected_glibc="$(glibc_version)"
  if [ -z "$detected_glibc" ]; then
    fail "Automatic Node.js installation requires a glibc-based Linux system with glibc 2.28 or newer. Install a working Node.js 22 manually, then rerun this installer"
  fi
  if ! version_at_least "$detected_glibc" "2.28"; then
    fail "Automatic Node.js installation requires glibc 2.28 or newer; detected glibc $detected_glibc. Upgrade the operating system or install a compatible Node.js 22 manually, then rerun this installer"
  fi
}

ensure_service_manager() {
  platform="$1"
  [ "$platform" = "linux" ] || return 0

  command -v systemctl >/dev/null 2>&1 || fail "Linux installation requires systemd user services, but systemctl is not available"
  if ! systemctl --user show-environment >/dev/null 2>&1; then
    current_user="${USER:-$(id -un)}"
    fail "Linux systemd user services are not available for this login. Ask an administrator to enable a user manager and, for unattended startup, loginctl enable-linger $current_user"
  fi
}

download_file() {
  url="$1"
  destination="$2"
  attempt=1
  while [ "$attempt" -le 3 ]; do
    if command -v curl >/dev/null 2>&1; then
      if curl -fL --connect-timeout 15 "$url" -o "$destination"; then
        return
      fi
    elif command -v wget >/dev/null 2>&1; then
      if wget -O "$destination" "$url"; then
        return
      fi
    else
      fail "curl or wget is required to download Node.js"
    fi
    rm -f "$destination"
    log "Download failed, retrying ($attempt/3)"
    attempt=$((attempt + 1))
  done
  fail "Unable to download $url after 3 attempts"
}

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
    return
  fi
  if command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
    return
  fi
  fail "sha256sum or shasum is required to verify Node.js"
}

ensure_profile_path() {
  profile_path="$1"
  marker="# >>> rCoding PATH >>>"
  if [ -f "$profile_path" ] && grep -F "$marker" "$profile_path" >/dev/null 2>&1; then
    return
  fi
  mkdir -p "$(dirname "$profile_path")"
  cat >>"$profile_path" <<'EOF'

# >>> rCoding PATH >>>
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) PATH="$HOME/.local/bin:$PATH" ;;
esac
export PATH
# <<< rCoding PATH <<<
EOF
}

cleanup_temp() {
  if [ -n "$INSTALL_TMP" ] && [ -d "$INSTALL_TMP" ]; then
    rm -rf "$INSTALL_TMP"
  fi
}

install_node_runtime() {
  platform="$1"
  architecture="$2"
  node_base="$3"
  bin_dir="$4"
  node_version="${RCODING_NODE_VERSION:-$DEFAULT_NODE_VERSION}"
  node_version="${node_version#v}"
  target_dir="$node_base/$node_version-$platform-$architecture"

  if [ -x "$target_dir/bin/node" ]; then
    installed_version="$("$target_dir/bin/node" --version 2>/dev/null || true)"
    installed_major="$(node_major "$installed_version")"
    if [ -n "$installed_major" ] && [ "$installed_major" -ge 22 ]; then
      log "Reusing Node.js $installed_version"
      link_node_runtime "$target_dir" "$bin_dir"
      return
    fi
  fi

  command -v tar >/dev/null 2>&1 || fail "tar is required to install Node.js"
  command -v gzip >/dev/null 2>&1 || fail "gzip is required to install Node.js"
  mkdir -p "$node_base" "$bin_dir"
  INSTALL_TMP="$(mktemp -d "$node_base/.install.XXXXXX")"
  trap cleanup_temp EXIT HUP INT TERM

  archive_name="node-v$node_version-$platform-$architecture.tar.gz"
  base_url="https://nodejs.org/dist/v${node_version}"
  archive_path="$INSTALL_TMP/$archive_name"
  sums_path="$INSTALL_TMP/SHASUMS256.txt"
  log "Downloading Node.js v$node_version for $platform-$architecture"
  download_file "$base_url/$archive_name" "$archive_path"
  download_file "$base_url/SHASUMS256.txt" "$sums_path"

  expected_hash="$(awk -v file="$archive_name" '$2 == file {print $1}' "$sums_path")"
  [ -n "$expected_hash" ] || fail "Node.js checksum entry is missing for $archive_name"
  actual_hash="$(sha256_file "$archive_path")"
  [ "$actual_hash" = "$expected_hash" ] || fail "Node.js SHA256 verification failed"

  tar -xzf "$archive_path" -C "$INSTALL_TMP"
  extracted_dir="$INSTALL_TMP/node-v$node_version-$platform-$architecture"
  [ -x "$extracted_dir/bin/node" ] || fail "Downloaded Node.js archive is incomplete"
  rm -rf "$target_dir"
  mv "$extracted_dir" "$target_dir"
  link_node_runtime "$target_dir" "$bin_dir"
  cleanup_temp
  INSTALL_TMP=""
  trap - EXIT HUP INT TERM
}

link_node_runtime() {
  target_dir="$1"
  bin_dir="$2"
  mkdir -p "$bin_dir"
  ln -sfn "$target_dir/bin/node" "$bin_dir/node"
  ln -sfn "$target_dir/bin/npm" "$bin_dir/npm"
  if [ -e "$target_dir/bin/npx" ]; then
    ln -sfn "$target_dir/bin/npx" "$bin_dir/npx"
  fi
  if [ -e "$target_dir/bin/corepack" ]; then
    ln -sfn "$target_dir/bin/corepack" "$bin_dir/corepack"
  fi
}

configure_shell_path() {
  ensure_profile_path "$HOME/.profile"
  case "${SHELL:-}" in
    */zsh) ensure_profile_path "$HOME/.zprofile" ;;
    */bash) ensure_profile_path "$HOME/.bash_profile" ;;
  esac
}

main() {
  show_banner
  step_start 1 "检查系统与架构"
  [ -n "${HOME:-}" ] || fail "HOME is not available"
  assert_not_root

  platform="$(normalize_platform "$(uname -s)")" || fail "Only Linux, macOS, and OpenHarmony are supported"
  architecture="$(normalize_arch "$(uname -m)")" || fail "Only x64 and arm64 are supported"
  step_ok "$platform / $architecture"

  step_start 2 "检查后台服务环境"
  ensure_service_manager "$platform"
  case "$platform" in
    linux) step_ok "systemd 用户服务可用" ;;
    openharmony) step_ok "OpenHarmony 内置后台服务可用，设备重启后需手动启动" ;;
    *) step_ok "macOS LaunchAgent 可用" ;;
  esac

  install_root="${RCODING_INSTALL_ROOT:-$HOME/.local/share/rcoding}"
  node_base="$install_root/node"
  npm_prefix="${RCODING_NPM_PREFIX:-$install_root/npm}"
  bin_dir="${RCODING_BIN_DIR:-$HOME/.local/bin}"

  mkdir -p "$install_root" "$npm_prefix" "$bin_dir"
  configure_shell_path
  PATH="$bin_dir:$PATH"
  export PATH

  step_start 3 "准备 Node.js 22 运行环境"
  use_existing_node=0
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    existing_major="$(node_major "$(node --version 2>/dev/null || true)")"
    if [ -n "$existing_major" ] && [ "$existing_major" -ge 22 ]; then
      use_existing_node=1
      node_bin="$(command -v node)"
      npm_bin="$(command -v npm)"
      log "Using existing Node.js $(node --version)"
    fi
  fi

  if [ "$use_existing_node" -eq 0 ]; then
    ensure_openharmony_system_node "$platform" "$use_existing_node"
    ensure_official_node_compatible "$platform"
    install_node_runtime "$platform" "$architecture" "$node_base" "$bin_dir"
    node_bin="$bin_dir/node"
    npm_bin="$bin_dir/npm"
  fi

  [ -x "$node_bin" ] || fail "Node.js installation did not produce an executable"
  [ -x "$npm_bin" ] || fail "npm installation did not produce an executable"
  node_version="$($node_bin --version 2>/dev/null || true)"
  step_ok "Node.js ${node_version:-22+}"

  step_start 4 "安装 Gateway npm 包"
  log "Installing @rcoding-lab/gateway into $npm_prefix"
  "$npm_bin" install --global --prefix "$npm_prefix" @rcoding-lab/gateway@latest --no-fund --no-audit

  gateway_source="$npm_prefix/bin/rcoding-gateway"
  [ -x "$gateway_source" ] || fail "npm did not install rcoding-gateway"
  ln -sfn "$gateway_source" "$bin_dir/rcoding-gateway"
  gateway_bin="$bin_dir/rcoding-gateway"
  gateway_version="$($gateway_bin --version)"
  step_ok "@rcoding-lab/gateway $gateway_version"

  step_start 5 "生成 Gateway 配置"
  log "Preparing Gateway configuration"
  "$gateway_bin" setup
  gateway_env_file="$(gateway_env_path)"
  admin_username="$(gateway_env_value "$gateway_env_file" GATEWAY_AUTH_USERNAME || true)"
  admin_password="$(gateway_env_value "$gateway_env_file" GATEWAY_AUTH_PASSWORD || true)"
  [ -n "$admin_username" ] || fail "Gateway 配置缺少管理员账号: $gateway_env_file"
  [ -n "$admin_password" ] || fail "Gateway 配置缺少管理员密码: $gateway_env_file"
  step_ok "配置和数据目录已就绪"

  run_gateway_service_step "$platform" "$gateway_bin" 6 "安装当前用户后台服务" install

  step_start 7 "启动并检查 Gateway"
  run_gateway_service_action "$platform" "$gateway_bin" start
  run_gateway_service_action "$platform" "$gateway_bin" status
  step_ok "后台服务已启动并通过状态检查"

  printf '\n%s\n' 'rCoding Gateway 安装完成'
  printf '版本：%s\n' "$gateway_version"
  printf '%s\n' '服务：运行正常'
  printf '配置：%s\n' "$gateway_env_file"
  printf '管理员账号：%s\n' "$admin_username"
  printf '管理员密码：%s\n' "$admin_password"
  printf '%s\n' '请妥善保存登录凭据，不要把安装日志发送给他人。'
  printf '%s\n' '命令：rcoding-gateway service status'
  log "如果当前终端还找不到 rcoding-gateway，请重新打开终端"
}

if [ "${RCODING_INSTALLER_SOURCE_ONLY:-0}" != "1" ]; then
  main "$@"
fi
