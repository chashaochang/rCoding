import type { RemoteSession } from "./session.js";
import type {
  UsageLedgerSnapshot,
  UsageLedgerTokenBreakdown,
} from "./usage-ledger.js";

export type AppUsagePeriod = "today" | "7d" | "all";

export interface AppUsageSummary {
  period: AppUsagePeriod;
  generatedAt: string;
  totalTokens: number;
  comparisonPercent: number | null;
  breakdownAvailable: boolean;
  breakdown: UsageLedgerTokenBreakdown;
  metrics: {
    activeSessions: number;
    averageTokensPerSession: number;
    medianTokensPerSession: number;
    peakLabel: string;
    peakTokens: number;
    effectiveTokens: number;
    cacheHitRate: number;
    outputRate: number;
    topThreeRate: number;
  };
  trend: Array<{
    key: string;
    label: string;
    tokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
  }>;
  topSessions: Array<{
    sessionId: string;
    title: string;
    workspacePath: string;
    tokens: number;
  }>;
  rankings: {
    sessions: AppUsageRankingRow[];
    workspaces: AppUsageRankingRow[];
    models: AppUsageRankingRow[];
  };
}

export interface AppUsageRankingRow {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  tokens: number;
  sessionId?: string;
}

export function parseAppUsagePeriod(value: string | null): AppUsagePeriod | undefined {
  return value === "today" || value === "7d" || value === "all" ? value : undefined;
}

export function buildAppUsageSummary(input: {
  now?: Date;
  period: AppUsagePeriod;
  snapshot: UsageLedgerSnapshot;
  sessions: RemoteSession[];
}): AppUsageSummary {
  const now = input.now ?? new Date();
  const range = periodRange(input.period, now);
  const previous = previousRange(input.period, range);
  const rawBuckets = Object.entries(input.snapshot.rawHourlyBuckets ?? input.snapshot.hourlyBuckets ?? {});
  const detailed = input.snapshot.detailedHourlyBuckets ?? {};
  const totalTokens = sumGlobalBuckets(rawBuckets, range.start, range.end);
  const previousTokens = previous
    ? sumGlobalBuckets(rawBuckets, previous.start, previous.end)
    : 0;
  const sessionTotals = new Map<string, number>();
  const detailedTrend = new Map<string, UsageLedgerTokenBreakdown>();
  let breakdown = emptyBreakdown();
  let detailedTotal = 0;

  for (const [hour, sessions] of Object.entries(detailed)) {
    const time = Date.parse(hour);
    if (!inRange(time, range.start, range.end)) {
      continue;
    }
    for (const [sessionId, value] of Object.entries(sessions)) {
      const normalized = normalizeBreakdown(value);
      breakdown = addBreakdown(breakdown, normalized);
      detailedTotal += normalized.totalTokens;
      sessionTotals.set(sessionId, (sessionTotals.get(sessionId) ?? 0) + normalized.totalTokens);
      const trendKey = usageTrendKey(new Date(hour), input.period);
      detailedTrend.set(
        trendKey,
        addBreakdown(detailedTrend.get(trendKey) ?? emptyBreakdown(), normalized),
      );
    }
  }

  const visibleSessions = new Map(
    input.sessions
      .filter((session) => !session.hiddenAt)
      .map((session) => [session.id, session]),
  );
  const sessionRows = [...sessionTotals.entries()]
    .map(([sessionId, tokens]) => ({ session: visibleSessions.get(sessionId), tokens }))
    .filter((row): row is { session: RemoteSession; tokens: number } => Boolean(row.session))
    .sort((left, right) => right.tokens - left.tokens)
    .map(({ session, tokens }) => ({
      sessionId: session.id,
      title: session.title || "未命名会话",
      workspacePath: session.workspacePath,
      modelLabel: session.modelLabel || session.modelOverride || "未知模型",
      provider: session.provider || session.modelProvider || "unknown",
      tokens,
    }));
  const topSessions = sessionRows.slice(0, 20).map(({ modelLabel: _modelLabel, provider: _provider, ...row }) => row);
  const activeValues = [...sessionTotals.values()].filter((value) => value > 0).sort((left, right) => left - right);
  const trend = buildTrend(rawBuckets, input.period, now).map((point) => ({
    ...point,
    ...(detailedTrend.get(point.key) ?? emptyBreakdown()),
    tokens: point.tokens,
  }));
  const peak = trend.reduce(
    (current, point) => point.tokens > current.tokens ? point : current,
    trend[0] ?? { label: "--", tokens: 0 },
  );
  const effectiveTokens = Math.max(0, breakdown.inputTokens - breakdown.cachedInputTokens) + breakdown.outputTokens;
  const sessionRankings: AppUsageRankingRow[] = sessionRows.slice(0, 20).map((row) => ({
    id: row.sessionId,
    sessionId: row.sessionId,
    label: row.title,
    sublabel: row.workspacePath,
    count: 1,
    tokens: row.tokens,
  }));

  return {
    period: input.period,
    generatedAt: now.toISOString(),
    totalTokens,
    comparisonPercent: previous ? percentChange(totalTokens, previousTokens) : null,
    breakdownAvailable: totalTokens === 0 || detailedTotal === totalTokens,
    breakdown,
    metrics: {
      activeSessions: activeValues.length,
      averageTokensPerSession: activeValues.length === 0 ? 0 : Math.round(detailedTotal / activeValues.length),
      medianTokensPerSession: median(activeValues),
      peakLabel: peak.label,
      peakTokens: peak.tokens,
      effectiveTokens,
      cacheHitRate: percent(breakdown.cachedInputTokens, breakdown.inputTokens),
      outputRate: percent(breakdown.outputTokens, detailedTotal),
      topThreeRate: percent(
        [...activeValues].sort((left, right) => right - left).slice(0, 3).reduce((sum, value) => sum + value, 0),
        detailedTotal,
      ),
    },
    trend,
    topSessions,
    rankings: {
      sessions: sessionRankings,
      workspaces: aggregateRankings(
        sessionRows,
        (row) => row.workspacePath || "未设置工作区",
        (row) => row.workspacePath || "未设置工作区",
        (row) => `${row.provider} · ${row.modelLabel}`,
      ),
      models: aggregateRankings(
        sessionRows,
        (row) => `${row.provider}:${row.modelLabel}`,
        (row) => row.modelLabel,
        (row) => row.provider,
      ),
    },
  };
}

function periodRange(period: AppUsagePeriod, now: Date): { start: number; end: number } {
  if (period === "all") {
    return { start: Number.NEGATIVE_INFINITY, end: now.getTime() };
  }
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === "7d") {
    start.setDate(start.getDate() - 6);
  }
  return { start: start.getTime(), end: now.getTime() };
}

function previousRange(period: AppUsagePeriod, range: { start: number; end: number }) {
  if (period === "all") return undefined;
  const duration = period === "today" ? 24 * 60 * 60 * 1000 : 7 * 24 * 60 * 60 * 1000;
  return { start: range.start - duration, end: range.start - 1 };
}

function buildTrend(
  buckets: Array<[string, number]>,
  period: AppUsagePeriod,
  now: Date,
): Array<{ key: string; label: string; tokens: number }> {
  const points = new Map<string, { key: string; label: string; tokens: number }>();
  const range = periodRange(period, now);
  if (period === "today") {
    const start = new Date(range.start);
    for (let hour = 0; hour <= now.getHours(); hour += 1) {
      const date = new Date(start);
      date.setHours(hour);
      const key = date.toISOString();
      points.set(key, { key, label: `${hour}:00`, tokens: 0 });
    }
  } else if (period === "7d") {
    for (let offset = 0; offset < 7; offset += 1) {
      const date = new Date(range.start);
      date.setDate(date.getDate() + offset);
      const key = localDayKey(date);
      points.set(key, { key, label: `${date.getMonth() + 1}/${date.getDate()}`, tokens: 0 });
    }
  }
  for (const [hour, tokens] of buckets) {
    const date = new Date(hour);
    if (!inRange(date.getTime(), range.start, range.end)) continue;
    const key = period === "today" ? floorHour(date).toISOString() : period === "7d" ? localDayKey(date) : localMonthKey(date);
    const existing = points.get(key);
    points.set(key, {
      key,
      label: existing?.label ?? `${date.getFullYear()}/${date.getMonth() + 1}`,
      tokens: (existing?.tokens ?? 0) + Math.max(0, Math.trunc(tokens)),
    });
  }
  return [...points.values()].sort((left, right) => left.key.localeCompare(right.key));
}

function usageTrendKey(date: Date, period: AppUsagePeriod): string {
  return period === "today"
    ? floorHour(date).toISOString()
    : period === "7d"
      ? localDayKey(date)
      : localMonthKey(date);
}

function sumGlobalBuckets(buckets: Array<[string, number]>, start: number, end: number): number {
  return buckets.reduce((total, [hour, tokens]) => {
    const time = Date.parse(hour);
    return inRange(time, start, end) ? total + Math.max(0, Math.trunc(tokens)) : total;
  }, 0);
}

function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return current <= 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

function inRange(value: number, start: number, end: number): boolean {
  return Number.isFinite(value) && value >= start && value <= end;
}

function floorHour(date: Date): Date {
  const value = new Date(date);
  value.setMinutes(0, 0, 0);
  return value;
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function localMonthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function emptyBreakdown(): UsageLedgerTokenBreakdown {
  return { totalTokens: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningOutputTokens: 0 };
}

function normalizeBreakdown(value: Partial<UsageLedgerTokenBreakdown>): UsageLedgerTokenBreakdown {
  return {
    totalTokens: Math.max(0, Math.trunc(value.totalTokens ?? 0)),
    inputTokens: Math.max(0, Math.trunc(value.inputTokens ?? 0)),
    cachedInputTokens: Math.max(0, Math.trunc(value.cachedInputTokens ?? 0)),
    outputTokens: Math.max(0, Math.trunc(value.outputTokens ?? 0)),
    reasoningOutputTokens: Math.max(0, Math.trunc(value.reasoningOutputTokens ?? 0)),
  };
}

function addBreakdown(left: UsageLedgerTokenBreakdown, right: UsageLedgerTokenBreakdown): UsageLedgerTokenBreakdown {
  return {
    totalTokens: left.totalTokens + right.totalTokens,
    inputTokens: left.inputTokens + right.inputTokens,
    cachedInputTokens: left.cachedInputTokens + right.cachedInputTokens,
    outputTokens: left.outputTokens + right.outputTokens,
    reasoningOutputTokens: left.reasoningOutputTokens + right.reasoningOutputTokens,
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 === 0
    ? Math.round((values[middle - 1] + values[middle]) / 2)
    : values[middle];
}

function percent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 1000) / 10;
}

function aggregateRankings<T extends { tokens: number }>(
  rows: T[],
  idOf: (row: T) => string,
  labelOf: (row: T) => string,
  sublabelOf: (row: T) => string,
): AppUsageRankingRow[] {
  const groups = new Map<string, AppUsageRankingRow>();
  for (const row of rows) {
    const id = idOf(row);
    const existing = groups.get(id);
    groups.set(id, {
      id,
      label: labelOf(row),
      sublabel: sublabelOf(row),
      count: (existing?.count ?? 0) + 1,
      tokens: (existing?.tokens ?? 0) + row.tokens,
    });
  }
  return [...groups.values()]
    .sort((left, right) => right.tokens - left.tokens)
    .slice(0, 20);
}
