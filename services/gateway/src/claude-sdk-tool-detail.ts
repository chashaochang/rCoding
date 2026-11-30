import type {
  AgentSafeValue,
  ToolTimelineDetail,
} from "./agent-runtime-event.js";
import { sanitizeAgentRuntimeValue } from "./agent-runtime-sanitize.js";

export function buildClaudeToolDetail(
  toolName: string,
  rawInput: unknown,
): ToolTimelineDetail {
  const input = asRecord(rawInput) ?? {};
  const normalizedName = toolName.trim().toLowerCase();

  if (matchesAny(normalizedName, ["bash", "shell", "terminal", "command"])) {
    return compact({
      type: "shell" as const,
      command: readString(input, ["command", "cmd", "script"]),
      cwd: readString(input, ["cwd", "working_directory", "workdir"]),
    });
  }

  if (matchesAny(normalizedName, ["read", "readfile", "read_file"])) {
    const offset = readInteger(input, ["offset", "start_line", "startLine"]);
    const limit = readInteger(input, ["limit", "line_count", "lineCount"]);
    const startLine = offset === undefined
      ? limit === undefined ? undefined : 1
      : Math.max(1, offset);
    return compact({
      type: "read" as const,
      path: readString(input, ["file_path", "path", "filename"]),
      startLine,
      endLine:
        startLine !== undefined && limit !== undefined
          ? startLine + Math.max(0, limit) - 1
          : undefined,
    });
  }

  if (matchesAny(normalizedName, ["write", "writefile", "write_file"])) {
    return compact({
      type: "write" as const,
      path: readString(input, ["file_path", "path", "filename"]),
      content: readString(input, ["content", "text"]),
    });
  }

  if (matchesAny(normalizedName, ["edit", "multiedit", "apply_patch", "patch"])) {
    return compact({
      type: "edit" as const,
      path: readString(input, ["file_path", "path", "filename"]),
      before: readString(input, ["old_string", "before", "oldText"]),
      after: readString(input, ["new_string", "after", "newText"]),
      diff: readString(input, ["patch", "diff"]),
    });
  }

  if (matchesAny(normalizedName, ["webfetch", "fetch", "http", "urlfetch"])) {
    return compact({
      type: "fetch" as const,
      url: readString(input, ["url", "uri"]),
    });
  }

  if (
    matchesAny(normalizedName, [
      "glob",
      "grep",
      "search",
      "websearch",
      "find",
    ])
  ) {
    return compact({
      type: "search" as const,
      query: readString(input, ["query", "pattern", "regex"]),
      path: readString(input, ["path", "directory", "cwd"]),
    });
  }

  if (matchesAny(normalizedName, ["task", "agent", "subagent"])) {
    return compact({
      type: "subagent" as const,
      agentType: readString(input, ["subagent_type", "agent_type", "type"]),
      task: readString(input, ["description", "prompt", "task"]),
    });
  }

  if (matchesAny(normalizedName, ["notebookedit"])) {
    return compact({
      type: "edit" as const,
      path: readString(input, ["notebook_path", "path"]),
      after: readString(input, ["new_source"]),
    });
  }

  if (matchesAny(normalizedName, ["toolsearch"])) {
    return compact({
      type: "search" as const,
      query: readString(input, ["query"]),
    });
  }

  const plainText = describeClaudeBuiltinTool(normalizedName, input);
  if (plainText !== undefined) {
    return { type: "plain-text", text: plainText };
  }

  return {
    type: "unknown",
    input: sanitizeAgentRuntimeValue(input),
  };
}

export function mergeClaudeToolResult(
  detail: ToolTimelineDetail,
  contentText: string,
  structuredResult: unknown,
  toolName?: string,
): ToolTimelineDetail {
  const structured = asRecord(structuredResult);
  const output = extractOutput(structured) || contentText;
  switch (detail.type) {
    case "shell":
      return compact({
        ...detail,
        output,
        exitCode: readInteger(structured, ["exitCode", "exit_code", "code"]),
      });
    case "read":
      // Read 的结构化结果把正文放在 file.content；tool_result 文本带行号前缀，仅作兜底。
      return compact({
        ...detail,
        content: readString(asRecord(structured?.file), ["content"]) ?? output,
      });
    case "write":
      return compact({
        ...detail,
        // 结构化结果的 content 是整份文件，与入参重复；只记录创建/更新结论。
        result: describeWriteResult(structured) ?? contentText,
      });
    case "edit":
      return compact({
        ...detail,
        diff: readEditDiff(structured) ?? detail.diff,
        result: structured ? undefined : output,
      });
    case "search":
      return compact({
        ...detail,
        output,
        matches: readStringArray(structured, ["matches", "files", "filenames"]),
      });
    case "fetch":
      return compact({
        ...detail,
        output,
        statusCode: readInteger(structured, ["statusCode", "status_code", "status", "code"]),
      });
    case "subagent":
      return compact({ ...detail, result: output });
    case "hook":
      return compact({
        ...detail,
        output,
        exitCode: readInteger(structured, ["exitCode", "exit_code", "code"]),
      });
    case "plain-text": {
      if (!detail.text) {
        return compact({ ...detail, text: output });
      }
      // 入参摘要已足够表达的工具，结果只是固定的英文确认语，不再追加。
      if (!output || isQuietResultTool(toolName)) {
        return detail;
      }
      return compact({ ...detail, text: `${detail.text}\n\n结果：\n${output}` });
    }
    case "file-change":
      return detail;
    case "unknown":
      return {
        ...detail,
        output: sanitizeAgentRuntimeValue(structuredResult ?? contentText),
      };
  }
}

export function extractClaudeToolResultText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return stringifySafe(sanitizeAgentRuntimeValue(content));
  }

  const parts: string[] = [];
  for (const block of content) {
    if (typeof block === "string") {
      parts.push(block);
      continue;
    }
    const record = asRecord(block);
    if (!record) {
      continue;
    }
    const text = readString(record, ["text", "content"]);
    if (text) {
      parts.push(text);
      continue;
    }
    if (record.type === "image") {
      parts.push("[图片结果]");
      continue;
    }
    if (record.type === "resource" || record.type === "resource_link") {
      parts.push(
        readString(record, ["title", "name", "uri"]) ?? "[资源结果]",
      );
    }
  }
  return parts.join("\n").trim();
}

const TODO_STATUS_MARK: Record<string, string> = {
  pending: "[ ]",
  in_progress: "[进行中]",
  completed: "[x]",
  deleted: "[已删除]",
};

/**
 * Claude Code 内置的协作类工具（待办、任务、提问、计划模式等）没有通用结构，
 * 转成可读的中文摘要，避免客户端只能看到原始 JSON。返回 undefined 表示不是这类工具。
 */
function describeClaudeBuiltinTool(
  normalizedName: string,
  input: Record<string, unknown>,
): string | undefined {
  switch (normalizedName) {
    case "todowrite": {
      const todos = Array.isArray(input.todos) ? input.todos.map(asRecord) : [];
      const lines = todos
        .filter((todo): todo is Record<string, unknown> => Boolean(todo))
        .map((todo) => {
          const status = readString(todo, ["status"]) ?? "pending";
          const text = status === "in_progress"
            ? readString(todo, ["activeForm", "content"])
            : readString(todo, ["content", "activeForm"]);
          return `${TODO_STATUS_MARK[status] ?? "[ ]"} ${text ?? ""}`.trimEnd();
        });
      return lines.length > 0 ? `待办清单\n${lines.join("\n")}` : "待办清单";
    }
    case "taskcreate":
      return joinLines([
        `新建任务：${readString(input, ["subject"]) ?? ""}`.trimEnd(),
        readString(input, ["description"]),
      ]);
    case "taskupdate": {
      const status = readString(input, ["status"]);
      return joinLines([
        `更新任务 #${readString(input, ["taskId"]) ?? "?"}${status ? ` ${TODO_STATUS_MARK[status] ?? status}` : ""}`,
        readString(input, ["subject"]),
        readString(input, ["description"]),
      ]);
    }
    case "taskget":
      return `查看任务 #${readString(input, ["taskId", "task_id"]) ?? "?"}`;
    case "tasklist":
      return "查看任务列表";
    case "taskstop":
      return `停止后台任务 ${readString(input, ["task_id", "shell_id"]) ?? ""}`.trimEnd();
    case "askuserquestion": {
      const questions = Array.isArray(input.questions) ? input.questions.map(asRecord) : [];
      const blocks = questions
        .filter((question): question is Record<string, unknown> => Boolean(question))
        .map((question) => {
          const options = Array.isArray(question.options)
            ? question.options
              .map(asRecord)
              .map((option) => readString(option, ["label"]))
              .filter((label): label is string => Boolean(label))
            : [];
          return joinLines([
            `问题：${readString(question, ["question", "header"]) ?? ""}`,
            options.length > 0 ? `选项：${options.join(" / ")}` : undefined,
          ]);
        });
      return blocks.length > 0 ? blocks.join("\n\n") : "向用户提问";
    }
    case "enterplanmode":
      return "进入计划模式";
    case "exitplanmode":
      return joinLines(["提交计划", readString(input, ["plan"])]);
    case "enterworktree":
      return `进入工作树 ${readString(input, ["name", "path"]) ?? ""}`.trimEnd();
    case "exitworktree":
      return "退出工作树";
    case "skill":
      return `使用技能 ${readString(input, ["skill", "name", "command"]) ?? ""}`.trimEnd();
    case "sendmessage":
      return joinLines([
        `发送消息给 ${readString(input, ["to", "recipient"]) ?? "?"}`,
        readString(input, ["message", "content", "summary"]),
      ]);
    default:
      return undefined;
  }
}

function isQuietResultTool(toolName: string | undefined): boolean {
  const name = toolName?.trim().toLowerCase() ?? "";
  return [
    "todowrite",
    "taskcreate",
    "taskupdate",
    "enterplanmode",
    "enterworktree",
    "exitworktree",
  ].includes(name);
}

function describeWriteResult(structured: Record<string, unknown> | undefined): string | undefined {
  const type = readString(structured, ["type"]);
  if (type === "create") {
    return "已创建文件";
  }
  if (type === "update") {
    return "已覆盖更新文件";
  }
  return undefined;
}

/** 优先使用 git diff；否则把 structuredPatch 的分块拼成统一 diff 文本。 */
function readEditDiff(structured: Record<string, unknown> | undefined): string | undefined {
  const direct = readString(structured, ["diff", "patch"])
    ?? readString(asRecord(structured?.gitDiff), ["patch"]);
  if (direct) {
    return direct;
  }
  const hunks = Array.isArray(structured?.structuredPatch) ? structured.structuredPatch : [];
  const parts: string[] = [];
  for (const rawHunk of hunks) {
    const hunk = asRecord(rawHunk);
    const lines = Array.isArray(hunk?.lines)
      ? hunk.lines.filter((line): line is string => typeof line === "string")
      : [];
    if (!hunk || lines.length === 0) {
      continue;
    }
    parts.push(
      `@@ -${readInteger(hunk, ["oldStart"]) ?? 0},${readInteger(hunk, ["oldLines"]) ?? 0} `
        + `+${readInteger(hunk, ["newStart"]) ?? 0},${readInteger(hunk, ["newLines"]) ?? 0} @@`,
      ...lines,
    );
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}

function joinLines(lines: Array<string | undefined>): string {
  return lines.filter((line): line is string => Boolean(line?.trim())).join("\n");
}

function extractOutput(source: Record<string, unknown> | undefined): string {
  if (!source) {
    return "";
  }
  const direct = readString(source, ["output", "content", "result", "text"]);
  if (direct) {
    return direct;
  }
  const stdout = readString(source, ["stdout"]);
  const stderr = readString(source, ["stderr"]);
  return [stdout, stderr].filter((item): item is string => Boolean(item)).join("\n");
}

function readString(
  source: Record<string, unknown> | undefined,
  keys: string[],
): string | undefined {
  if (!source) {
    return undefined;
  }
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.length > 0) {
      return value;
    }
  }
  return undefined;
}

function readInteger(
  source: Record<string, unknown> | undefined,
  keys: string[],
): number | undefined {
  if (!source) {
    return undefined;
  }
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return Math.trunc(value);
    }
  }
  return undefined;
}

function readStringArray(
  source: Record<string, unknown> | undefined,
  keys: string[],
): string[] | undefined {
  if (!source) {
    return undefined;
  }
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) {
      const result = value.filter((item): item is string => typeof item === "string");
      return result.length > 0 ? result : undefined;
    }
  }
  return undefined;
}

function matchesAny(value: string, candidates: string[]): boolean {
  return candidates.some((candidate) => value === candidate || value.endsWith(`__${candidate}`));
}

function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as T;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

function stringifySafe(value: AgentSafeValue): string {
  if (typeof value === "string") {
    return value;
  }
  return JSON.stringify(value);
}
