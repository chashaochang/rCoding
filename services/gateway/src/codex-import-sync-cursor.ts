export interface CodexImportSyncCursor {
  providerSessionId: string;
  archivePath?: string;
  offset: number;
  partialLine?: string;
  updatedAt?: string;
}

export interface CodexImportSyncCursorSnapshot {
  version: 1;
  cursors: Record<string, CodexImportSyncCursor>;
  updatedAt?: string;
}

export interface CodexImportSyncCursorStoreLike {
  get(providerSessionId: string): CodexImportSyncCursor | undefined;
  upsert(
    providerSessionId: string,
    cursor: Omit<CodexImportSyncCursor, "providerSessionId" | "updatedAt">,
  ): void;
  delete(providerSessionId: string): void;
}

export class CodexImportSyncCursorStore
  implements CodexImportSyncCursorStoreLike
{
  private readonly cursors = new Map<string, CodexImportSyncCursor>();

  constructor(
    seed?: CodexImportSyncCursorSnapshot,
    private readonly onChange?: (snapshot: CodexImportSyncCursorSnapshot) => void,
  ) {
    for (const [providerSessionId, cursor] of Object.entries(
      seed?.cursors ?? {},
    )) {
      const normalized = normalizeCursor(providerSessionId, cursor);
      if (normalized) {
        this.cursors.set(providerSessionId, normalized);
      }
    }
  }

  get(providerSessionId: string): CodexImportSyncCursor | undefined {
    const cursor = this.cursors.get(providerSessionId);
    return cursor ? { ...cursor } : undefined;
  }

  upsert(
    providerSessionId: string,
    cursor: Omit<CodexImportSyncCursor, "providerSessionId" | "updatedAt">,
  ): void {
    const normalized = normalizeCursor(providerSessionId, {
      ...cursor,
      providerSessionId,
      updatedAt: new Date().toISOString(),
    });
    if (!normalized) {
      return;
    }

    this.cursors.set(providerSessionId, normalized);
    this.onChange?.(this.toSnapshot());
  }

  delete(providerSessionId: string): void {
    if (!this.cursors.delete(providerSessionId)) {
      return;
    }
    this.onChange?.(this.toSnapshot());
  }

  toSnapshot(): CodexImportSyncCursorSnapshot {
    return {
      version: 1,
      cursors: Object.fromEntries(
        [...this.cursors.entries()].sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      ),
      updatedAt: new Date().toISOString(),
    };
  }
}

function normalizeCursor(
  providerSessionId: string,
  cursor: Partial<CodexImportSyncCursor>,
): CodexImportSyncCursor | undefined {
  const normalizedProviderSessionId =
    cursor.providerSessionId?.trim() || providerSessionId.trim();
  if (!normalizedProviderSessionId) {
    return undefined;
  }

  const offset = Math.max(0, Math.floor(Number(cursor.offset) || 0));
  return {
    providerSessionId: normalizedProviderSessionId,
    archivePath:
      typeof cursor.archivePath === "string" && cursor.archivePath.trim()
        ? cursor.archivePath.trim()
        : undefined,
    offset,
    partialLine:
      typeof cursor.partialLine === "string" ? cursor.partialLine : undefined,
    updatedAt:
      typeof cursor.updatedAt === "string" && cursor.updatedAt.trim()
        ? cursor.updatedAt
        : undefined,
  };
}
