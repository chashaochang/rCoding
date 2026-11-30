export type EventHistoryRetentionReason =
  | "expired"
  | "session-capacity"
  | "global-capacity";

export interface EventHistoryRetentionPolicy {
  retentionDays: number;
  maxBackupBytes: number;
  maxBackupBytesPerSession: number;
}

export interface EventHistoryArchiveFile {
  sessionId: string;
  fileName: string;
  filePath: string;
  sizeBytes: number;
  modifiedAtMs: number;
}

export interface EventHistoryRetentionCandidate
  extends EventHistoryArchiveFile {
  reason: EventHistoryRetentionReason;
}

export interface EventHistoryRetentionReasonTotal {
  fileCount: number;
  bytes: number;
}

export interface EventHistoryRetentionAudit {
  scannedAt: string;
  sessionCount: number;
  fileCount: number;
  totalBytes: number;
  oldestModifiedAt?: string;
  newestModifiedAt?: string;
  candidates: EventHistoryRetentionCandidate[];
  candidateBytes: number;
  remainingBytes: number;
  reasonTotals: Record<
    EventHistoryRetentionReason,
    EventHistoryRetentionReasonTotal
  >;
}

export interface EventHistoryRetentionExecutionResult
  extends EventHistoryRetentionAudit {
  executed: boolean;
  deletedFileCount: number;
  deletedBytes: number;
  skippedFileCount: number;
  errors: string[];
}

const DAY_MS = 24 * 60 * 60 * 1_000;

export const DEFAULT_EVENT_HISTORY_RETENTION_POLICY: EventHistoryRetentionPolicy = {
  retentionDays: 90,
  maxBackupBytes: 8 * 1_024 * 1_024 * 1_024,
  maxBackupBytesPerSession: 1 * 1_024 * 1_024 * 1_024,
};

export function normalizeEventHistoryRetentionPolicy(
  input: Partial<EventHistoryRetentionPolicy> = {},
): EventHistoryRetentionPolicy {
  return {
    retentionDays: normalizeLimit(
      input.retentionDays,
      DEFAULT_EVENT_HISTORY_RETENTION_POLICY.retentionDays,
    ),
    maxBackupBytes: normalizeLimit(
      input.maxBackupBytes,
      DEFAULT_EVENT_HISTORY_RETENTION_POLICY.maxBackupBytes,
    ),
    maxBackupBytesPerSession: normalizeLimit(
      input.maxBackupBytesPerSession,
      DEFAULT_EVENT_HISTORY_RETENTION_POLICY.maxBackupBytesPerSession,
    ),
  };
}

export function selectEventHistoryRetentionCandidates(
  inputFiles: EventHistoryArchiveFile[],
  policyInput: Partial<EventHistoryRetentionPolicy>,
  nowMs = Date.now(),
): EventHistoryRetentionAudit {
  const policy = normalizeEventHistoryRetentionPolicy(policyInput);
  const files = normalizeArchiveFiles(inputFiles);
  const filesBySession = groupFilesBySession(files);
  const protectedPaths = new Set<string>();
  for (const sessionFiles of filesBySession.values()) {
    const latest = [...sessionFiles].sort(compareArchiveFiles).at(-1);
    if (latest) {
      protectedPaths.add(latest.filePath);
    }
  }

  const selected = new Map<string, EventHistoryRetentionCandidate>();
  const select = (
    file: EventHistoryArchiveFile,
    reason: EventHistoryRetentionReason,
  ): boolean => {
    if (protectedPaths.has(file.filePath) || selected.has(file.filePath)) {
      return false;
    }
    selected.set(file.filePath, { ...file, reason });
    return true;
  };

  if (policy.retentionDays > 0) {
    const cutoffMs = nowMs - policy.retentionDays * DAY_MS;
    for (const file of files) {
      if (file.modifiedAtMs < cutoffMs) {
        select(file, "expired");
      }
    }
  }

  if (policy.maxBackupBytesPerSession > 0) {
    for (const sessionFiles of filesBySession.values()) {
      let remainingSessionBytes = sumBytes(
        sessionFiles.filter((file) => !selected.has(file.filePath)),
      );
      if (remainingSessionBytes <= policy.maxBackupBytesPerSession) {
        continue;
      }
      for (const file of sessionFiles) {
        if (remainingSessionBytes <= policy.maxBackupBytesPerSession) {
          break;
        }
        if (select(file, "session-capacity")) {
          remainingSessionBytes -= file.sizeBytes;
        }
      }
    }
  }

  const totalBytes = sumBytes(files);
  let remainingBytes = totalBytes - sumBytes([...selected.values()]);
  if (policy.maxBackupBytes > 0 && remainingBytes > policy.maxBackupBytes) {
    for (const file of files) {
      if (remainingBytes <= policy.maxBackupBytes) {
        break;
      }
      if (select(file, "global-capacity")) {
        remainingBytes -= file.sizeBytes;
      }
    }
  }

  const candidates = [...selected.values()];
  const candidateBytes = sumBytes(candidates);
  const reasonTotals = createReasonTotals();
  for (const candidate of candidates) {
    reasonTotals[candidate.reason].fileCount += 1;
    reasonTotals[candidate.reason].bytes += candidate.sizeBytes;
  }

  const oldest = files.at(0);
  const newest = files.at(-1);
  return {
    scannedAt: new Date(nowMs).toISOString(),
    sessionCount: filesBySession.size,
    fileCount: files.length,
    totalBytes,
    oldestModifiedAt: oldest
      ? new Date(oldest.modifiedAtMs).toISOString()
      : undefined,
    newestModifiedAt: newest
      ? new Date(newest.modifiedAtMs).toISOString()
      : undefined,
    candidates,
    candidateBytes,
    remainingBytes: totalBytes - candidateBytes,
    reasonTotals,
  };
}

function normalizeArchiveFiles(
  inputFiles: EventHistoryArchiveFile[],
): EventHistoryArchiveFile[] {
  const uniqueFiles = new Map<string, EventHistoryArchiveFile>();
  for (const file of inputFiles) {
    if (!file.filePath || !file.sessionId || !file.fileName) {
      continue;
    }
    uniqueFiles.set(file.filePath, {
      ...file,
      sizeBytes: normalizeLimit(file.sizeBytes, 0),
      modifiedAtMs: Number.isFinite(file.modifiedAtMs)
        ? file.modifiedAtMs
        : 0,
    });
  }
  return [...uniqueFiles.values()].sort(compareArchiveFiles);
}

function groupFilesBySession(
  files: EventHistoryArchiveFile[],
): Map<string, EventHistoryArchiveFile[]> {
  const result = new Map<string, EventHistoryArchiveFile[]>();
  for (const file of files) {
    const sessionFiles = result.get(file.sessionId) ?? [];
    sessionFiles.push(file);
    result.set(file.sessionId, sessionFiles);
  }
  return result;
}

function compareArchiveFiles(
  left: EventHistoryArchiveFile,
  right: EventHistoryArchiveFile,
): number {
  return (
    left.modifiedAtMs - right.modifiedAtMs
    || left.fileName.localeCompare(right.fileName)
    || left.filePath.localeCompare(right.filePath)
  );
}

function normalizeLimit(value: number | undefined, fallback: number): number {
  if (!Number.isFinite(value) || value === undefined || value < 0) {
    return fallback;
  }
  return Math.floor(value);
}

function sumBytes(files: Array<{ sizeBytes: number }>): number {
  return files.reduce((total, file) => total + file.sizeBytes, 0);
}

function createReasonTotals(): Record<
  EventHistoryRetentionReason,
  EventHistoryRetentionReasonTotal
> {
  return {
    expired: { fileCount: 0, bytes: 0 },
    "session-capacity": { fileCount: 0, bytes: 0 },
    "global-capacity": { fileCount: 0, bytes: 0 },
  };
}
