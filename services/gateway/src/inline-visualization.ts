import path from "node:path";

export type AssistantContentBlock =
  | { type: "markdown"; text: string }
  | { type: "inline-visualization"; file: string; displayName: string };

const INLINE_VISUALIZATION_PATTERN = /::codex-inline-vis\{file="([^"\r\n]+)"\}/g;
export const MAX_INLINE_VISUALIZATIONS_PER_MESSAGE = 4;

function normalizeVisualizationFile(value: string): string | undefined {
  const normalized = value.trim().replaceAll("\\", "/");
  if (
    normalized.length === 0 ||
    normalized.length > 512 ||
    path.posix.isAbsolute(normalized) ||
    normalized.includes("\0") ||
    normalized.split("/").includes("..")
  ) {
    return undefined;
  }

  const cleaned = path.posix.normalize(normalized);
  if (
    cleaned === "." ||
    cleaned.startsWith("../") ||
    path.posix.extname(cleaned).toLowerCase() !== ".html"
  ) {
    return undefined;
  }
  return cleaned;
}

export function parseAssistantContentBlocks(text: string): AssistantContentBlock[] {
  if (!text.includes("::codex-inline-vis")) {
    return text.length > 0 ? [{ type: "markdown", text }] : [];
  }

  const blocks: AssistantContentBlock[] = [];
  let cursor = 0;
  let acceptedCount = 0;
  for (const match of text.matchAll(INLINE_VISUALIZATION_PATTERN)) {
    const index = match.index ?? 0;
    const fullMarker = match[0];
    const file = normalizeVisualizationFile(match[1] ?? "");
    if (!file || acceptedCount >= MAX_INLINE_VISUALIZATIONS_PER_MESSAGE) {
      continue;
    }

    const markdown = text.slice(cursor, index);
    if (markdown.length > 0) {
      blocks.push({ type: "markdown", text: markdown });
    }
    blocks.push({
      type: "inline-visualization",
      file,
      displayName: path.posix.basename(file),
    });
    acceptedCount += 1;
    cursor = index + fullMarker.length;
  }

  if (acceptedCount === 0) {
    return text.length > 0 ? [{ type: "markdown", text }] : [];
  }
  const trailing = text.slice(cursor);
  if (trailing.length > 0) {
    blocks.push({ type: "markdown", text: trailing });
  }
  return blocks;
}

export function attachInlineVisualizationBlocks(
  item: Record<string, unknown>,
): Record<string, unknown> {
  if (item.type !== "agentMessage" || typeof item.text !== "string") {
    return item;
  }
  const contentBlocks = parseAssistantContentBlocks(item.text);
  if (!contentBlocks.some((block) => block.type === "inline-visualization")) {
    return item;
  }
  return { ...item, contentBlocks };
}
