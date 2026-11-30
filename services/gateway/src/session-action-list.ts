export const MAX_SESSION_ACTION_LIST_LIMIT = 1_000;

export interface SessionActionListQuery {
  status?: string;
  limit?: number;
}

export function parseSessionActionListLimit(
  value: string | null,
): number | undefined {
  if (value == null || value.trim().length === 0) {
    return undefined;
  }

  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return MAX_SESSION_ACTION_LIST_LIMIT;
  }
  return Math.min(parsed, MAX_SESSION_ACTION_LIST_LIMIT);
}

export function filterSessionActionList<T extends { status: string }>(
  items: T[],
  query: SessionActionListQuery,
): T[] {
  const normalizedStatus = query.status?.trim().toLowerCase();
  const filtered = normalizedStatus
    ? items.filter((item) => item.status === normalizedStatus)
    : [...items];

  if (query.limit === undefined) {
    return filtered;
  }

  // 操作存储按创建顺序维护，显式 limit 返回最近记录。
  return filtered.slice(-Math.max(1, query.limit));
}
