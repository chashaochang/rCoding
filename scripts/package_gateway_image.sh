#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# 默认按脚本真实位置反推仓库根目录，避免把构建路径硬编码到 /data。
# 如需在特殊目录复用，也可以显式传入 ROOT_DIR 环境变量覆盖。
ROOT_DIR="${ROOT_DIR:-$(cd "$SCRIPT_DIR/.." && pwd)}"
DEFAULT_VERSION="$(sed -n 's/^version: \([0-9]\+\.[0-9]\+\.[0-9]\+\).*/\1/p' "$ROOT_DIR/apps/mobile/pubspec.yaml" | head -n 1)"
IMAGE_VERSION="${1:-${DEFAULT_VERSION:-1.0.0}}"
CODEX_VERSION="${CODEX_VERSION:-0.140.0}"
IMAGE_NAME="${IMAGE_NAME:-rcodinglab/rcoding-gateway}"
FULL_IMAGE_TAG="${IMAGE_NAME}:${IMAGE_VERSION}"
OUTPUT_DIR="${OUTPUT_DIR:-$ROOT_DIR/dist}"
OUTPUT_FILE="${OUTPUT_FILE:-$OUTPUT_DIR/gateway-image-${IMAGE_VERSION}.tar}"

mkdir -p "$OUTPUT_DIR"

echo "[package_gateway_image] building ${FULL_IMAGE_TAG}"
docker build \
  --build-arg CODEX_VERSION="${CODEX_VERSION}" \
  -f "$ROOT_DIR/deploy/docker/Dockerfile" \
  -t "${FULL_IMAGE_TAG}" \
  "$ROOT_DIR"

echo "[package_gateway_image] saving ${FULL_IMAGE_TAG} -> ${OUTPUT_FILE}"
docker save -o "${OUTPUT_FILE}" "${FULL_IMAGE_TAG}"

echo "[package_gateway_image] done"
echo "image=${FULL_IMAGE_TAG}"
echo "tar=${OUTPUT_FILE}"
