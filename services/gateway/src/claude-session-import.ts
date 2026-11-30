import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ImportableThreadSummary, ImportedSessionReplay } from "./codex-session-import.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";

interface ClaudeArchiveLine {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeJsonParse(line: string): ClaudeArchiveLine | undefined {
  try {
    return JSON.parse(line) as ClaudeArchiveLine;
  } catch {
    return undefined;
  }
}

function relativeTimeIso(timestamp: string | undefined, fallback: string): string {
  if (timestamp && Date.parse(timestamp)) {
    return new Date(timestamp).toISOString();
  }
  return fallback;
}

async function listJsonlFiles(directoryPath: string): Promise<string[]> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];

  for (const entry of entries) {
    const currentPath = path.join(directoryPath, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listJsonlFiles(currentPath)));
      continue;
    }

    if (entry.isFile() && entry.name.endsWith(".jsonl")) {
      files.push(currentPath);
    }
  }

  return files;
}

export class ClaudeSessionImportService {
  private readonly claudeProjectsRootPath: string;

  constructor(claudeHomePath = path.join(os.homedir(), ".claude")) {
    this.claudeProjectsRootPath = path.join(claudeHomePath, "projects");
  }

  async listImportableThreads(existingSessionIds: Set<string>): Promise<ImportableThreadSummary[]> {
    const files = await listJsonlFiles(this.claudeProjectsRootPath);
    const summaries: ImportableThreadSummary[] = [];

    for (const filePath of files) {
      const sessionId = path.basename(filePath, ".jsonl");
      if (!sessionId || existingSessionIds.has(sessionId)) {
        continue;
      }

      const lines = await this.readArchiveLines(filePath);
      const summary = buildClaudeSummaryFromLines(sessionId, lines);
      if (summary) {
        summaries.push(summary);
      }
    }

    return summaries.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  }

  async loadReplayBySessionId(sessionId: string): Promise<ImportedSessionReplay | undefined> {
    const archiveFilePath = await this.findArchiveFileBySessionId(sessionId);
    if (!archiveFilePath) {
      return undefined;
    }

    return buildClaudeReplayFromLines(sessionId, await this.readArchiveLines(archiveFilePath));
  }

  private async findArchiveFileBySessionId(sessionId: string): Promise<string | undefined> {
    const files = await listJsonlFiles(this.claudeProjectsRootPath);
    return files.find((filePath) => path.basename(filePath, ".jsonl") === sessionId);
  }

  private async readArchiveLines(filePath: string): Promise<ClaudeArchiveLine[]> {
    const content = await fs.readFile(filePath, "utf-8").catch(() => "");
    return content
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map(safeJsonParse)
      .filter((line): line is ClaudeArchiveLine => line != null);
  }
}

function buildClaudeSummaryFromLines(
  sessionId: string,
  lines: ClaudeArchiveLine[],
): ImportableThreadSummary | undefined {
  const replay = buildClaudeReplayFromLines(sessionId, lines);
  if (!replay) {
    return undefined;
  }

  return {
    id: sessionId,
    provider: "claude-code",
    title: replay.title,
    preview: replay.prompt,
    workspacePath: replay.workspacePath,
    createdAt: replay.createdAt,
    updatedAt: replay.updatedAt,
    hasReplayableHistory: replay.events.length > 0,
  };
}

function buildClaudeReplayFromLines(
  sessionId: string,
  lines: ClaudeArchiveLine[],
): ImportedSessionReplay | undefined {
  if (lines.length === 0) {
    return undefined;
  }

  let title = sessionId;
  let prompt = "";
  let latestPrompt = "";
  let workspacePath = "";
  let modelLabel = "";
  let createdAt = "";
  let updatedAt = "";
  let promptConsumed = false;
  const replayEvents: ServerMessage[] = [];
  const pendingToolCalls = new Map<string, { command: string }>();

  for (const line of lines) {
    const payload = claudeLinePayload(line);
    const timestamp = relativeTimeIso(line.timestamp, createdAt || new Date(0).toISOString());
    if (!createdAt && Date.parse(timestamp)) {
      createdAt = timestamp;
    }
    updatedAt = timestamp;

    if (line.type === "ai-title") {
      title = normalizeText(payload.aiTitle) || title;
      continue;
    }

    workspacePath = normalizeText(payload.cwd) || workspacePath;
    const message = isRecord(payload.message) ? payload.message : undefined;
    if (message) {
      modelLabel = normalizeText(message.model) || modelLabel;
    }

    if (line.type === "user") {
      const userText = extractClaudeUserText(payload);
      if (userText.length === 0 || isClaudeToolResult(payload)) {
        const toolResultEvent = buildClaudeToolResultEvent(sessionId, payload, pendingToolCalls, timestamp);
        if (toolResultEvent) {
          replayEvents.push(toolResultEvent);
        }
        continue;
      }

      if (!promptConsumed) {
        prompt = userText;
        title = title === sessionId ? userText.slice(0, 48) || title : title;
        latestPrompt = userText;
        promptConsumed = true;
        continue;
      }

      latestPrompt = userText;
      replayEvents.push({
        type: "session-user-input",
        sessionId,
        timestamp,
        payload: {
          sessionId,
          prompt: userText,
        },
      });
      continue;
    }

    if (line.type === "assistant") {
      const assistantText = extractClaudeAssistantText(payload);
      for (const toolCall of extractClaudeToolCalls(payload)) {
        pendingToolCalls.set(toolCall.id, { command: toolCall.command });
      }

      if (assistantText.length === 0) {
        continue;
      }

      replayEvents.push({
        type: "session-output",
        sessionId,
        timestamp,
        payload: buildAgentMessageOutputPayload(
          sessionId,
          `claude-imported-agent-${replayEvents.length + 1}`,
          assistantText,
        ),
      });
    }
  }

  if (!prompt && title === sessionId) {
    return undefined;
  }

  const baseTime = createdAt || new Date(0).toISOString();
  const finalUpdatedAt = updatedAt || baseTime;

  return {
    prompt: prompt || title,
    title,
    latestPrompt: latestPrompt || prompt || title,
    workspacePath,
    modelLabel: modelLabel || undefined,
    modelProvider: "Anthropic",
    createdAt: baseTime,
    updatedAt: finalUpdatedAt,
    events: [
      ...trimReplayEventsToRecentRounds(replayEvents, 5),
      {
        type: "session-finished",
        sessionId,
        timestamp: finalUpdatedAt,
        payload: {
          sessionId,
          status: "completed",
          exitCode: 0,
          session: undefined as never,
        },
      },
    ],
  };
}

function trimReplayEventsToRecentRounds(events: ServerMessage[], maxRounds: number): ServerMessage[] {
  if (maxRounds <= 0 || events.length === 0) {
    return [];
  }

  const userIndexes: number[] = [];
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]?.type === "session-user-input") {
      userIndexes.push(index);
    }
  }

  const totalRounds = userIndexes.length + 1;
  const roundsToDrop = totalRounds - maxRounds;
  if (roundsToDrop <= 0) {
    return [...events];
  }

  const startIndex = userIndexes[roundsToDrop - 1];
  if (typeof startIndex !== "number") {
    return [...events];
  }

  return events.slice(startIndex);
}

function claudeLinePayload(line: ClaudeArchiveLine): Record<string, unknown> {
  // Claude Code jsonl 通常把 message、cwd、sessionId 放在顶层；
  // 少数桥接场景可能复用 payload，这里兼容两种形态。
  return line.payload ?? (line as unknown as Record<string, unknown>);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value != null && !Array.isArray(value);
}

function extractClaudeUserText(payload: Record<string, unknown>): string {
  const message = isRecord(payload.message) ? payload.message : undefined;
  if (!message) {
    return "";
  }

  const directContent = message.content;
  if (typeof directContent === "string") {
    return directContent.trim();
  }

  if (!Array.isArray(directContent)) {
    return "";
  }

  return directContent
    .flatMap((item) => {
      if (!isRecord(item) || item.type !== "text") {
        return [];
      }
      const text = normalizeText(item.text);
      return text ? [text] : [];
    })
    .join("\n\n")
    .trim();
}

function isClaudeToolResult(payload: Record<string, unknown>): boolean {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  return Array.isArray(content) && content.some((item) => isRecord(item) && item.type === "tool_result");
}

function extractClaudeAssistantText(payload: Record<string, unknown>): string {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return "";
  }

  return content
    .flatMap((item) => {
      if (!isRecord(item) || item.type !== "text") {
        return [];
      }
      const text = normalizeText(item.text);
      return text ? [text] : [];
    })
    .join("\n\n")
    .trim();
}

function extractClaudeToolCalls(payload: Record<string, unknown>): Array<{ id: string; command: string }> {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return [];
  }

  return content.flatMap((item) => {
    if (!isRecord(item) || item.type !== "tool_use") {
      return [];
    }

    const id = normalizeText(item.id);
    if (!id) {
      return [];
    }

    const name = normalizeText(item.name) || "tool";
    const input = isRecord(item.input) ? item.input : {};
    const command = normalizeText(input.command) || `${name} ${JSON.stringify(input)}`;
    return [{ id, command }];
  });
}

function buildClaudeToolResultEvent(
  sessionId: string,
  payload: Record<string, unknown>,
  pendingToolCalls: Map<string, { command: string }>,
  timestamp: string,
): ServerMessage | undefined {
  const message = isRecord(payload.message) ? payload.message : undefined;
  const content = message?.content;
  if (!Array.isArray(content)) {
    return undefined;
  }

  for (const item of content) {
    if (!isRecord(item) || item.type !== "tool_result") {
      continue;
    }

    const toolUseId = normalizeText(item.tool_use_id);
    const pendingToolCall = pendingToolCalls.get(toolUseId);
    if (!pendingToolCall) {
      continue;
    }

    const output = typeof item.content === "string" ? item.content : JSON.stringify(item.content ?? "");
    pendingToolCalls.delete(toolUseId);
    return {
      type: "session-output",
      sessionId,
      timestamp,
      payload: buildCommandOutputPayload(
        sessionId,
        `claude-imported-command-${toolUseId}`,
        pendingToolCall.command,
        normalizeText(output),
        item.is_error === true ? 1 : 0,
      ),
    };
  }

  return undefined;
}

function buildAgentMessageOutputPayload(
  sessionId: string,
  itemId: string,
  text: string,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: JSON.stringify({
      threadId: sessionId,
      item: {
        type: "agentMessage",
        id: itemId,
        text,
      },
    }),
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "agentMessage",
        id: itemId,
        text,
      },
    },
  };
}

function buildCommandOutputPayload(
  sessionId: string,
  itemId: string,
  command: string,
  aggregatedOutput: string,
  exitCode: number,
): SessionOutputPayload {
  return {
    sessionId,
    stream: "event",
    chunk: JSON.stringify({
      threadId: sessionId,
      item: {
        type: "commandExecution",
        id: itemId,
        command,
        aggregatedOutput,
        exitCode,
      },
    }),
    format: "jsonl",
    eventType: "item/completed",
    jsonPayload: {
      threadId: sessionId,
      item: {
        type: "commandExecution",
        id: itemId,
        command,
        aggregatedOutput,
        exitCode,
      },
    },
  };
}
