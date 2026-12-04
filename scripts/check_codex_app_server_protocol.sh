#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'EOF'
Usage:
  ./scripts/check_codex_app_server_protocol.sh \
    --baseline <version> --target <version> --report <path>

Optional test/offline inputs:
  --baseline-schema-dir <path>
  --target-schema-dir <path>
EOF
}

BASELINE_VERSION=""
TARGET_VERSION=""
REPORT_PATH=""
BASELINE_SCHEMA_DIR=""
TARGET_SCHEMA_DIR=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --baseline)
      BASELINE_VERSION="${2:-}"
      shift 2
      ;;
    --target)
      TARGET_VERSION="${2:-}"
      shift 2
      ;;
    --report)
      REPORT_PATH="${2:-}"
      shift 2
      ;;
    --baseline-schema-dir)
      BASELINE_SCHEMA_DIR="${2:-}"
      shift 2
      ;;
    --target-schema-dir)
      TARGET_SCHEMA_DIR="${2:-}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Unknown argument: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if [ -z "$BASELINE_VERSION" ] || [ -z "$TARGET_VERSION" ] || [ -z "$REPORT_PATH" ]; then
  usage >&2
  exit 2
fi

command -v node >/dev/null 2>&1 || {
  printf 'node is required\n' >&2
  exit 1
}

TEMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/rcoding-codex-protocol.XXXXXX")"
cleanup() {
  rm -rf "$TEMP_ROOT"
}
trap cleanup EXIT

generate_schema() {
  local version="$1"
  local output_dir="$2"
  mkdir -p "$output_dir"
  npx --yes "@openai/codex@${version}" app-server generate-json-schema --out "$output_dir"
}

if [ -z "$BASELINE_SCHEMA_DIR" ]; then
  BASELINE_SCHEMA_DIR="$TEMP_ROOT/baseline"
  generate_schema "$BASELINE_VERSION" "$BASELINE_SCHEMA_DIR"
fi
if [ -z "$TARGET_SCHEMA_DIR" ]; then
  TARGET_SCHEMA_DIR="$TEMP_ROOT/target"
  generate_schema "$TARGET_VERSION" "$TARGET_SCHEMA_DIR"
fi

mkdir -p "$(dirname "$REPORT_PATH")"

node --input-type=module - \
  "$BASELINE_SCHEMA_DIR" \
  "$TARGET_SCHEMA_DIR" \
  "$BASELINE_VERSION" \
  "$TARGET_VERSION" \
  "$REPORT_PATH" <<'EOF'
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const [baselineDir, targetDir, baselineVersion, targetVersion, reportPath] =
  process.argv.slice(2);

async function listJsonFiles(root, relative = "") {
  const directory = path.join(root, relative);
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const nextRelative = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      files.push(...await listJsonFiles(root, nextRelative));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(nextRelative.split(path.sep).join("/"));
    }
  }
  return files.sort();
}

function collectMethods(value, methods) {
  if (Array.isArray(value)) {
    for (const item of value) collectMethods(item, methods);
    return;
  }
  if (!value || typeof value !== "object") return;
  const record = value;
  const method = record.properties?.method;
  if (method && typeof method === "object") {
    if (typeof method.const === "string") methods.add(method.const);
    if (Array.isArray(method.enum)) {
      for (const item of method.enum) {
        if (typeof item === "string") methods.add(item);
      }
    }
  }
  for (const child of Object.values(record)) collectMethods(child, methods);
}

async function inspect(root) {
  const files = await listJsonFiles(root);
  const methods = new Set();
  const hashes = new Map();
  for (const relative of files) {
    const source = await readFile(path.join(root, relative), "utf8");
    hashes.set(relative, createHash("sha256").update(source).digest("hex"));
    collectMethods(JSON.parse(source), methods);
  }
  return { files, hashes, methods: [...methods].sort() };
}

const baseline = await inspect(baselineDir);
const target = await inspect(targetDir);
const baselineMethods = new Set(baseline.methods);
const targetMethods = new Set(target.methods);
const added = target.methods.filter((method) => !baselineMethods.has(method));
const removed = baseline.methods.filter((method) => !targetMethods.has(method));
const allFiles = new Set([...baseline.files, ...target.files]);
const changedFiles = [...allFiles]
  .filter((file) => baseline.hashes.get(file) !== target.hashes.get(file))
  .sort();

const section = (title, values) => [
  `## ${title}`,
  "",
  ...(values.length > 0 ? values.map((value) => `- \`${value}\``) : ["- 无"]),
  "",
];

const report = [
  "# Codex App Server 协议差分",
  "",
  `- 基线版本：\`${baselineVersion}\``,
  `- 目标版本：\`${targetVersion}\``,
  `- 基线方法数：\`${baseline.methods.length}\``,
  `- 目标方法数：\`${target.methods.length}\``,
  `- 变化 Schema 文件数：\`${changedFiles.length}\``,
  "",
  ...section("新增方法", added),
  ...section("删除方法", removed),
  ...section("变化 Schema 文件", changedFiles),
].join("\n");

await writeFile(reportPath, `${report}\n`, "utf8");
process.stdout.write(
  `Codex app-server protocol: ${baselineVersion} -> ${targetVersion}; `
    + `added=${added.length}, removed=${removed.length}, changedFiles=${changedFiles.length}\n`,
);
EOF

