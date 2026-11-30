import type { SessionChangesSummary } from "./session-changes.js";

export const CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT = 8;

export function selectPendingSessionActions<T extends { status: string }>(
  items: T[],
): T[] {
  return items.filter((item) => item.status === "pending");
}

export function buildConsoleWorkbenchChanges(
  changes: SessionChangesSummary,
): SessionChangesSummary {
  return {
    ...changes,
    // Console 抽屉只展示最近 8 个文件，计数仍保留摘要窗口内的全量结果。
    files: changes.files.slice(0, CONSOLE_WORKBENCH_CHANGED_FILE_LIMIT),
  };
}
