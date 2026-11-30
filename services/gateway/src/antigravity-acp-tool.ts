import type { ToolCallUpdate } from "@agentclientprotocol/sdk";
import { truncateUtf8Text } from "./agent-runtime-sanitize.js";
import { writePatch } from "./pi-agent-write-diff.js";
import { AntigravityError } from "./antigravity-acp-process.js";

export interface AntigravityDetail {
  key: string; title: string; body: string; truncated?: boolean; path?: string; format?: "diff"; created?: boolean; insertions?: number; deletions?: number;
}
export interface AntigravityToolState {
  title: string; kind: string; status: string; command?: string; exitCode?: number;
  fields: Map<string, AntigravityDetail>;
}
const kinds: Record<string, string> = {
  execute: "shell", read: "read", edit: "edit", delete: "file-change", move: "file-change", search: "search", fetch: "fetch",
};

/** 只提取用于操作判断的已知字段；认证、环境及未知原始对象不进入历史。 */
export function updateAntigravityTool(update: ToolCallUpdate, previous?: AntigravityToolState): AntigravityToolState {
  const status = update.status ?? previous?.status ?? "pending";
  // 已完成工具仍可补充详情，但迟到的进行中更新不能在轮次结束时被误判为失败。
  const next: AntigravityToolState = {
    ...previous, title: update.title?.trim() || previous?.title || "工具",
    kind: update.kind ?? previous?.kind ?? "other",
    status: previous && ["completed", "failed"].includes(previous.status) && !["completed", "failed"].includes(status)
      ? previous.status : status,
    fields: update.content != null || update.locations != null || update.rawInput != null || update.rawOutput != null
      ? new Map(previous?.fields) : previous?.fields ?? new Map(),
  };
  const add = (key: string, title: string, body: unknown, extra: Partial<AntigravityDetail> = {}) => {
    if (typeof body === "string") next.fields.set(key, { key, title, body, ...extra });
  };
  const raw = record(update.rawInput), result = record(update.rawOutput);
  const command = text(raw.command) ?? (next.kind === "execute" ? text(update.rawInput) : undefined);
  if (command !== undefined) { next.command = command; add("command", "命令", command); }
  add("path", "文件", text(raw.path) ?? text(raw.file_path));
  add("query", "查询", text(raw.query) ?? text(raw.pattern));
  add("url", "地址", raw.url);
  add("cwd", "工作目录", raw.cwd);
  add("description", "说明", text(raw.description) ?? text(raw.summary));
  add("focus", "当前阶段", text(raw.focus));
  if (update.locations != null) add("locations", "文件位置", update.locations.map((location) =>
    `${location.path}${location.line == null ? "" : `:${location.line}`}`).join("\n"));
  const exit = result.exitCode ?? result.exit_code;
  if (typeof exit === "number" && Number.isSafeInteger(exit)) next.exitCode = exit;
  // content 是整组替换，状态更新省略 content 时保留已知结果。
  if (update.content != null) {
    if (update.content.length > 128) throw new AntigravityError("limit");
    for (const key of next.fields.keys()) if (key.startsWith("content:")) next.fields.delete(key);
    const output: string[] = [];
    update.content.forEach((entry, index) => {
      if (entry.type === "content" && entry.content.type === "text") output.push(entry.content.text);
      if (entry.type === "diff") {
        // 线性 Diff 也需限制行对象数量，防止大量空行放大内存开销。
        if ((entry.oldText?.match(/\n/g)?.length ?? 0) + (entry.newText.match(/\n/g)?.length ?? 0) > 40_000) {
          throw new AntigravityError("limit");
        }
        const patch = writePatch(entry.oldText ?? "", entry.newText, entry.path, entry.oldText == null);
        let insertions = 0, deletions = 0;
        // 用完整补丁统计，不能从 4 KB 预览推算文件增删行数。
        for (const line of patch.split("\n").slice(2)) {
          if (line.startsWith("+")) insertions++;
          else if (line.startsWith("-")) deletions++;
        }
        add(`content:diff:${index}`, "Diff 详情", patch,
          { path: entry.path, format: "diff", created: entry.oldText == null, insertions, deletions });
      }
      if (entry.type === "content" && entry.content.type === "resource_link") add(`content:resource:${index}`, "资源", entry.content.uri);
    });
    add("content:output", "输出", output.join("\n"));
  }
  const rawText = text(update.rawOutput) ?? text(result.stdout) ?? text(result.output) ?? text(result.text);
  if (rawText !== undefined) add("raw-output", "结果", rawText);
  add("stderr", "错误输出", result.stderr);
  return next;
}

const previews = new WeakMap<Map<string, AntigravityDetail>, { details: AntigravityDetail[]; fullFields: Record<string, string> }>();

function projectDetails(state: AntigravityToolState) {
  const cached = previews.get(state.fields);
  if (cached) return cached;
  const fullFields: Record<string, string> = {};
  const details: AntigravityDetail[] = [];
  for (const field of state.fields.values()) {
    if (!field.body) continue;
    const preview = truncateUtf8Text(field.body, 4000);
    details.push({ ...field, body: preview.text, ...(preview.truncated ? { truncated: true } : {}) });
    if (preview.truncated) fullFields[field.key] = field.body;
  }
  // 超量详情合并为可分页的文本，不静默丢弃后面的文件或输出。
  if (details.length > 256) {
    const rest = [...state.fields.values()].filter((field) => field.body).slice(255)
      .map((field) => `${field.title}\n${field.body}`).join("\n\n");
    for (const detail of details.slice(255)) delete fullFields[detail.key];
    details.splice(255, details.length, { key: "more", title: "其他详情", body: truncateUtf8Text(rest, 4000).text, truncated: true });
    fullFields.more = rest;
  }
  const projected = { details, fullFields };
  previews.set(state.fields, projected);
  return projected;
}

export function projectAntigravityTool(id: string, state: AntigravityToolState) {
  const { details, fullFields } = projectDetails(state);
  return {
    item: {
      id, type: state.kind === "execute" ? "commandExecution" : "dynamicToolCall", kind: state.kind,
      toolType: kinds[state.kind] ?? "unknown", title: truncateUtf8Text(state.title, 1024).text,
      status: state.status === "in_progress" ? "inProgress" : state.status,
      ...(state.command === undefined ? {} : { command: truncateUtf8Text(state.command, 4000).text }),
      ...(state.exitCode === undefined ? {} : { exitCode: state.exitCode }),
      ...(state.fields.has("content:output") ? { output: truncateUtf8Text(state.fields.get("content:output")!.body, 4000).text } : {}),
      details,
      ...(state.status === "completed" ? { changes: details.filter((detail) => detail.format === "diff" && detail.path)
        .map((detail) => ({ path: detail.path, status: detail.created ? "added" : "modified", diff: detail.body,
          insertions: detail.insertions, deletions: detail.deletions,
          diffTruncated: detail.truncated === true, detailKey: detail.key })) } : {}),
    }, fullFields,
  };
}
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function text(value: unknown): string | undefined { return typeof value === "string" ? value : undefined; }
