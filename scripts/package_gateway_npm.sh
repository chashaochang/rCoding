#!/usr/bin/env bash
set -euo pipefail

PUBLISH=false
TAG="latest"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --publish)
      PUBLISH=true
      shift
      ;;
    --tag)
      TAG="${2:?缺少 --tag 参数值}"
      shift 2
      ;;
    *)
      echo "未知参数: $1" >&2
      exit 1
      ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATEWAY_DIR="$ROOT_DIR/services/gateway"
DIST_DIR="$ROOT_DIR/dist/npm"

# Load private-worktree credentials when the optional helper is available.
if [ -f "$ROOT_DIR/scripts/lib/load_local_secrets.sh" ]; then
  # shellcheck source=lib/load_local_secrets.sh
  source "$ROOT_DIR/scripts/lib/load_local_secrets.sh"
  load_local_secrets "$ROOT_DIR"
fi

require_command() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "未找到命令: $1" >&2
    exit 1
  fi
}

require_command npm
require_command tar
require_command sha256sum

mkdir -p "$DIST_DIR"

npm_publish() {
  local package_path="$1"
  local tag="$2"

  if [ -z "${NPM_TOKEN:-}" ]; then
    npm publish "$package_path" --access public --tag "$tag"
    return
  fi

  local temporary_npmrc
  temporary_npmrc="$(mktemp)"
  trap 'rm -f "$temporary_npmrc"' RETURN
  {
    printf '%s\n' 'registry=https://registry.npmjs.org/'
    printf '%s\n' "//registry.npmjs.org/:_authToken=${NPM_TOKEN}"
  } >"$temporary_npmrc"

  npm publish "$package_path" --access public --tag "$tag" --userconfig "$temporary_npmrc"
}

(
  cd "$GATEWAY_DIR"
  npm ci
  rm -rf dist
  # npm pack runs the required typecheck, tests and build through prepack.
  package_name="$(npm pack --pack-destination "$DIST_DIR" | tail -n 1)"
  package_path="$DIST_DIR/$package_name"

  entries="$(tar -tf "$package_path")"
  blocked="$(printf '%s\n' "$entries" | grep -E '^package/(src|native|runtime)/|\.(ts|cts|mts|map|go|ps1|sh|pyc|pyo)$|\.test\.|(^|/)(test|tests|__tests__|__pycache__|docs/plans|tmp)(/|$)|(^|/)\.env$|(^|/)\.git(/|$)|(^|/)AGENTS\.md$' || true)"
  if [ -n "$blocked" ]; then
    echo "npm 包包含禁止分发内容:" >&2
    printf '%s\n' "$blocked" >&2
    exit 1
  fi

  if printf '%s\n' "$entries" | grep -Eq '^package/dist/(provider-reasoning-policy(-route)?\.js|console-assets/console-provider-reasoning\.(js|css)(\.(br|gz))?)$'; then
    echo "npm 包包含已移除的 Provider 推理配置资源" >&2
    exit 1
  fi

  # 防止增量构建重新带入已撤下的搜索资源或旧自动安装器。
  if printf '%s\n' "$entries" | grep -Eq '^package/dist/(runtime-skills/houhoukang-search(/|$)|bundled-codex-skills\.js$)'; then
    echo "npm 包包含已移除的 Houhoukang Search 资源" >&2
    exit 1
  fi

  unexpected_executables="$(
    printf '%s\n' "$entries" |
      grep -E '\.exe$' |
      grep -Ev '^package/dist/windows-launcher/windows-(x64|arm64)/rcoding-windows-launcher\.exe$' ||
      true
  )"
  if [ -n "$unexpected_executables" ]; then
    echo "npm 包包含未授权的 Windows 可执行文件:" >&2
    printf '%s\n' "$unexpected_executables" >&2
    exit 1
  fi

  for pattern in \
    '^package/dist/index\.js$' \
    '^package/dist/cli\.js$' \
    '^package/dist/retired-codex-skills\.js$' \
    '^package/dist/model-reasoning-policy\.json$' \
    '^package/dist/third-party-notices/OpenMausBot/LICENSE$' \
    '^package/dist/third-party-notices/OpenMausBot/NOTICE$' \
    '^package/dist/model-reasoning-policy-store\.js$' \
    '^package/dist/model-reasoning-policy-route\.js$' \
    '^package/dist/console-assets/console-model-reasoning\.js$' \
    '^package/dist/console-assets/console-model-reasoning-data\.js$' \
    '^package/dist/console-assets/console-model-reasoning\.css$' \
    '^package/dist/console-assets/index\.html$' \
    '^package/dist/console-assets/index\.html\.br$' \
    '^package/dist/console-assets/index\.html\.gz$' \
    '^package/dist/console-assets/vendor/marked-18\.0\.11\.mjs$' \
    '^package/dist/console-assets/vendor/marked-18\.0\.11-LICENSE\.txt$' \
    '^package/dist/console-assets/console-reply-preview-shell\.js$' \
    '^package/dist/console-assets/vendor/code-reader-6\.0\.0\.mjs$' \
    '^package/dist/console-assets/vendor/code-reader-6\.0\.0\.mjs\.br$' \
    '^package/dist/console-assets/vendor/code-reader-6\.0\.0\.mjs\.gz$' \
    '^package/dist/console-assets/vendor/inter-5\.2\.8/wght\.css$' \
    '^package/dist/console-assets/vendor/inter-5\.2\.8/LICENSE$' \
    '^package/dist/console-assets/vendor/THIRD_PARTY_LICENSES\.txt$' \
    '^package/dist/windows-launcher/windows-x64/rcoding-windows-launcher\.exe$' \
    '^package/dist/windows-launcher/windows-arm64/rcoding-windows-launcher\.exe$' \
    '^package/package\.json$' \
    '^package/README\.md$' \
    '^package/LICENSE$'; do
    if ! printf '%s\n' "$entries" | grep -E "$pattern" >/dev/null; then
      echo "npm 包缺少必要内容: $pattern" >&2
      exit 1
    fi
  done

  inter_font_count="$(
    printf '%s\n' "$entries" \
      | grep -E '^package/dist/console-assets/vendor/inter-5\.2\.8/files/[^/]+\.woff2$' \
      | wc -l \
      | tr -d ' '
  )"
  if [ "$inter_font_count" != "7" ]; then
    echo "npm 包内 Inter 字体文件数量异常: 期望 7，实际 $inter_font_count" >&2
    exit 1
  fi

  echo "npm 包已生成: $package_path"
  sha256sum "$package_path"

  if [ "$PUBLISH" = true ]; then
    npm_publish "$package_path" "$TAG"
  fi
)
