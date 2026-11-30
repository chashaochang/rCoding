export const UNDO_LIMITS = {
  diffBytes: 4 * 1024 * 1024, activeDiffBytes: 16 * 1024 * 1024,
  files: 128, fileBytes: 10 * 1024 * 1024, turnBytes: 32 * 1024 * 1024,
  storeBytes: 256 * 1024 * 1024, records: 128, retentionMs: 7 * 24 * 60 * 60 * 1000,
  previewMs: 5 * 60 * 1000, pendingCaptures: 16,
} as const;

const messages: Record<string, string> = {
  record_missing: "本轮没有可用的撤销记录，无法还原当时的文件内容。",
  unsupported_provider: "当前 Agent 尚未提供可安全撤销的完整轮次记录。",
  incomplete: "本轮修改记录不完整，暂时无法撤销。",
  unsupported_format: "本轮包含暂不支持撤销的文件或差异格式。",
  too_large: "本轮修改超出撤销记录容量，暂时无法撤销。",
  unsafe_path: "本轮包含无法安全访问的文件路径。",
  conflict: "文件已有后续修改或与记录不匹配，请先处理冲突。",
  workspace_busy: "这个工作区还有任务或文件操作正在进行，请稍后重试。",
  recording: "正在保存本轮修改记录，请稍后重试。",
  expired_preview: "文件状态或预览已变化，请重新检查后确认。",
  request_conflict: "操作请求与上次记录不同，请重新打开确认。",
  storage_error: "无法保存撤销记录，请检查磁盘空间与文件权限。",
  interrupted: "上次文件操作未完成，请先恢复到操作前状态。",
  invalid_request: "撤销请求无效，请重新打开确认。",
};

export class TurnFileUndoError extends Error {
  constructor(readonly code: string, readonly status = 409) {
    super(messages[code] ?? "无法完成文件操作，请重新检查后重试。");
    this.name = "TurnFileUndoError";
  }
}

export type UndoAction = "undo" | "redo" | "recover";
export type UndoState = "ready" | "undone" | "applying" | "unavailable";
export interface UndoImage { sha256: string; bytes: number; mode: number }
export interface UndoFile { path: string; before: UndoImage | null; after: UndoImage | null }
export interface UndoChange { path: string; previousPath?: string; status: "added" | "deleted" | "modified" | "renamed" }
export interface UndoRecord {
  version: 1; sessionId: string; turnId: string; workspacePath: string;
  workspaceIdentity: string; createdAt: number; updatedAt: number; revision: number;
  state: UndoState; reason?: string; files: UndoFile[]; changes: UndoChange[];
  operation?: { requestId: string; action: UndoAction; origin: "ready" | "undone" };
  receipts: Array<{ requestId: string; action: UndoAction }>;
}
export interface UndoPreview {
  sessionId: string; turnId: string; state: UndoState | "recording";
  action: UndoAction | null; token?: string; reason?: string; message?: string;
  completedRequestIds?: string[];
  files: Array<UndoChange & { conflict: boolean }>;
}
