import type { RemoteSession, SessionProvider } from "./session.js";
import type {
  SessionTokenUsageSnapshot,
  SessionTokenUsageStoreSnapshot,
} from "./session-token-usage.js";
import type { UsageLedgerSession, UsageLedgerSnapshot } from "./usage-ledger.js";
import type { UsageHistorySupplementSnapshot } from "./usage-history-supplement.js";

export type ConsoleUsagePeriod = "today" | "7d" | "14d" | "30d" | "all";
export type ConsoleAnalyticsTone = "ok" | "attention" | "risk";

export interface ConsoleUsageAnalytics {
  generatedAt: string;
  period: ConsoleUsagePeriod;
  lifetimeRawTotalTokens: number;
  tokenBreakdown: ConsoleTokenBreakdown;
  trend: ConsoleUsageTrendPoint[];
  rankings: ConsoleUsageRankings;
  contextPressure: ConsoleContextPressureRow[];
  estimatedCost: ConsoleEstimatedCost;
  dailyActivity: ConsoleDailyActivityPoint[];
  providerBreakdown: ConsoleProviderBreakdownRow[];
}

export interface ConsoleDailyActivityPoint {
  date: string;
  rawTokens: number;
  effectiveTokens: number;
  sessionCount: number;
}

export interface ConsoleProviderBreakdownRow {
  id: string;
  label: string;
  sessionCount: number;
  rawTokens: number;
  effectiveTokens: number;
  sharePercent: number;
}

export interface ConsoleTokenBreakdown {
  rawTotalTokens: number;
  effectiveTotalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  lastRawTokens: number;
  lastEffectiveTokens: number;
  cacheHitRate: number;
}

export interface ConsoleUsageTrendPoint {
  key: string;
  label: string;
  rawTokens: number;
  effectiveTokens: number;
}

export interface ConsoleUsageRankings {
  sessions: ConsoleUsageRankingRow[];
  workspaces: ConsoleUsageRankingRow[];
  providers: ConsoleUsageRankingRow[];
  models: ConsoleUsageRankingRow[];
}

export interface ConsoleUsageRankingRow {
  id: string;
  label: string;
  sublabel: string;
  count: number;
  rawTokens: number;
  effectiveTokens: number;
}

export interface ConsoleContextPressureRow {
  sessionId: string;
  title: string;
  workspacePath: string;
  modelLabel: string;
  totalTokens: number;
  modelContextWindow: number;
  usedPercent: number;
  tone: ConsoleAnalyticsTone;
}

export interface ConsoleEstimatedCost {
  estimated: true;
  currency: "USD";
  amount: number;
  unitPricePerMillionTokens: number;
  tokenBasis: "effective";
}

export interface BuildConsoleUsageAnalyticsInput {
  now?: Date;
  period?: ConsoleUsagePeriod;
  sessions: RemoteSession[];
  usageLedgerSnapshot: UsageLedgerSnapshot;
  tokenUsageSnapshot?: SessionTokenUsageStoreSnapshot;
  usageHistorySupplement?: UsageHistorySupplementSnapshot;
  costPerMillionTokens?: number;
}

interface SessionUsageRow {
  session: RemoteSession;
  ledger?: UsageLedgerSession;
  token?: SessionTokenUsageSnapshot;
  rawTokens: number;
  effectiveTokens: number;
  lastRawTokens: number;
  lastEffectiveTokens: number;
}

const DEFAULT_COST_PER_MILLION_TOKENS = 0.86;

export type ConsoleUsageView = Omit<ConsoleUsageAnalytics, "rankings" | "contextPressure" | "estimatedCost">;

export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput): ConsoleUsageAnalytics;
export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput, compact: boolean): ConsoleUsageView;
export function buildConsoleUsageAnalytics(input: BuildConsoleUsageAnalyticsInput, compact = false): ConsoleUsageView {
  const now = input.now ?? new Date();
  const period = input.period ?? "7d";
  const rows = input.sessions
    .filter((session) => !session.hiddenAt)
    .map((session) => buildSessionUsageRow(
      session,
      input.usageLedgerSnapshot.sessions?.[session.id],
      input.tokenUsageSnapshot?.sessions?.[session.id],
    ));
  const tokenBreakdown = buildTokenBreakdown(rows);
  const trend = buildTrend(input.usageLedgerSnapshot, period, now);
  const dailyActivity = mergeDailyActivitySupplement(
    buildDailyActivity(
      input.usageLedgerSnapshot,
      now,
    ),
    input.usageHistorySupplement,
  );

  const view = {
    generatedAt: now.toISOString(),
    period,
    // 生命周期累计独立读取完整账本，不受当前会话删除或隐藏状态影响。
    lifetimeRawTotalTokens: buildLifetimeRawTotalTokens(
      input.usageLedgerSnapshot,
      input.usageHistorySupplement,
    ),
    tokenBreakdown,
    trend,
    dailyActivity,
    providerBreakdown: buildProviderBreakdown(
      input.usageLedgerSnapshot,
      input.sessions,
      period,
      now,
    ),
  };
  if (compact) return view;
  const periodEffectiveTokens = sum(trend, (point) => point.effectiveTokens);
  const full: ConsoleUsageAnalytics = {
    ...view,
    rankings: buildRankings(rows),
    contextPressure: buildContextPressure(rows),
    estimatedCost: {
      estimated: true,
      currency: "USD",
      amount: roundMoney(
        (periodEffectiveTokens / 1_000_000)
          * (input.costPerMillionTokens ?? DEFAULT_COST_PER_MILLION_TOKENS),
      ),
      unitPricePerMillionTokens:
        input.costPerMillionTokens ?? DEFAULT_COST_PER_MILLION_TOKENS,
      tokenBasis: "effective",
    },
  };
  return full;
}

function buildLifetimeRawTotalTokens(
  snapshot: UsageLedgerSnapshot,
  supplement: UsageHistorySupplementSnapshot | undefined,
): number {
  const sessionIds = new Set([
    ...Object.keys(snapshot.sessions ?? {}),
    ...Object.keys(supplement?.sessions ?? {}),
  ]);
  let total = 0;
  for (const sessionId of sessionIds) {
    const production = snapshot.sessions?.[sessionId];
    const productionRawTokens = tokenCount(
      production?.rawTotalTokens ?? production?.totalTokens,
    );
    const recoveredRawTokens = tokenCount(
      supplement?.sessions?.[sessionId]?.rawTokens,
    );
    total = addTokenCount(
      total,
      Math.max(productionRawTokens, recoveredRawTokens),
    );
  }
  return total;
}

function mergeDailyActivitySupplement(
  points: ConsoleDailyActivityPoint[],
  supplement: UsageHistorySupplementSnapshot | undefined,
): ConsoleDailyActivityPoint[] {
  if (!supplement) {
    return points;
  }
  const supplementDaily = supplement.daily ?? {};
  return points.map((point) => {
    const recovered = supplementDaily[point.date];
    if (!recovered) {
      return point;
    }
    return {
      date: point.date,
      rawTokens: Math.max(point.rawTokens, recovered.rawTokens),
      effectiveTokens: Math.max(
        point.effectiveTokens,
        recovered.effectiveTokens,
      ),
      sessionCount: Math.max(point.sessionCount, recovered.sessionCount),
    };
  });
}

function buildDailyActivity(
  snapshot: UsageLedgerSnapshot,
  now: Date,
): ConsoleDailyActivityPoint[] {
  const points = emptyDailyActivity(now);
  const pointMap = new Map(points.map((point) => [point.date, point]));
  const dailySessionIds = new Map<string, Set<string>>();
  const detailedBuckets = Object.entries(snapshot.detailedHourlyBuckets ?? {});

  if (detailedBuckets.length > 0) {
    for (const [hour, sessionBreakdowns] of detailedBuckets) {
      const time = Date.parse(hour);
      if (!Number.isFinite(time) || time > now.getTime()) continue;
      const key = localDayKey(new Date(time));
      const point = pointMap.get(key);
      if (!point) continue;
      for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
        // 隐藏只影响会话列表；Gateway 级历史日历必须保留全部真实小时桶。
        const rawTokens = tokenCount(breakdown.totalTokens);
        const effectiveTokens = effectiveBreakdownTokens(breakdown);
        point.rawTokens = addTokenCount(point.rawTokens, rawTokens);
        point.effectiveTokens = addTokenCount(
          point.effectiveTokens,
          effectiveTokens,
        );
        if (rawTokens > 0 || effectiveTokens > 0) {
          let ids = dailySessionIds.get(key);
          if (!ids) {
            ids = new Set();
            dailySessionIds.set(key, ids);
          }
          ids.add(sessionId);
        }
      }
    }
    for (const point of points) {
      point.sessionCount = dailySessionIds.get(point.date)?.size ?? 0;
    }
    return points;
  }

  // 老账本没有会话级小时桶时，只回退到全局小时桶，不猜测每日会话数。
  aggregateHourlyBucketsByDay(
    snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {},
    pointMap,
    "rawTokens",
    now,
  );
  aggregateHourlyBucketsByDay(
    snapshot.hourlyBuckets ?? {},
    pointMap,
    "effectiveTokens",
    now,
  );
  return points;
}

function buildProviderBreakdown(
  snapshot: UsageLedgerSnapshot,
  sessions: RemoteSession[],
  period: ConsoleUsagePeriod,
  now: Date,
): ConsoleProviderBreakdownRow[] {
  const detailedBuckets = Object.entries(snapshot.detailedHourlyBuckets ?? {});
  if (detailedBuckets.length === 0) {
    return [];
  }

  const visibleSessions = new Map(
    sessions
      .filter((session) => !session.hiddenAt)
      .map((session) => [session.id, session]),
  );
  const startMs = usagePeriodStartMs(period, now);
  const rows = new Map<string, ConsoleProviderBreakdownRow & { sessionIds: Set<string> }>();

  for (const [hour, sessionBreakdowns] of detailedBuckets) {
    const time = Date.parse(hour);
    if (!Number.isFinite(time) || time < startMs || time > now.getTime()) {
      continue;
    }
    for (const [sessionId, breakdown] of Object.entries(sessionBreakdowns)) {
      const session = visibleSessions.get(sessionId);
      if (!session) continue;
      const providerId = session.providerConfigId?.trim()
        || session.provider
        || "unknown";
      const label = session.providerDisplayName?.trim()
        || providerLabel(session.provider)
        || "未记录 Provider";
      let row = rows.get(providerId);
      if (!row) {
        row = {
          id: providerId,
          label,
          sessionCount: 0,
          rawTokens: 0,
          effectiveTokens: 0,
          sharePercent: 0,
          sessionIds: new Set(),
        };
        rows.set(providerId, row);
      }
      row.rawTokens = addTokenCount(row.rawTokens, breakdown.totalTokens);
      row.effectiveTokens = addTokenCount(
        row.effectiveTokens,
        effectiveBreakdownTokens(breakdown),
      );
      row.sessionIds.add(sessionId);
    }
  }

  // 用户看到的 Provider 构成统一按原始 Token 计算；有效 Token 仅保留给兼容和内部效率分析。
  const totalRawTokens = [...rows.values()].reduce(
    (total, row) => addTokenCount(total, row.rawTokens),
    0,
  );
  return [...rows.values()]
    .map(({ sessionIds, ...row }) => ({
      ...row,
      sessionCount: sessionIds.size,
      sharePercent: percent(row.rawTokens, totalRawTokens),
    }))
    .sort((left, right) => (
      right.rawTokens - left.rawTokens
      || right.effectiveTokens - left.effectiveTokens
      || left.label.localeCompare(right.label)
    ));
}

function emptyDailyActivity(
  now: Date,
  dayCount = 366,
): ConsoleDailyActivityPoint[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const points: ConsoleDailyActivityPoint[] = [];
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const date = new Date(today);
    date.setDate(date.getDate() - offset);
    points.push({
      date: localDayKey(date),
      rawTokens: 0,
      effectiveTokens: 0,
      sessionCount: 0,
    });
  }
  return points;
}

function aggregateHourlyBucketsByDay(
  buckets: Record<string, number>,
  pointMap: Map<string, ConsoleDailyActivityPoint>,
  field: "rawTokens" | "effectiveTokens",
  now: Date,
): void {
  for (const [hour, tokens] of Object.entries(buckets)) {
    const time = Date.parse(hour);
    if (!Number.isFinite(time) || time > now.getTime()) continue;
    const point = pointMap.get(localDayKey(new Date(time)));
    if (point) {
      point[field] = addTokenCount(point[field], tokens);
    }
  }
}

function usagePeriodStartMs(period: ConsoleUsagePeriod, now: Date): number {
  if (period === "all") return Number.NEGATIVE_INFINITY;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (period === "today") return start.getTime();
  const dayCount = period === "7d" ? 7 : period === "14d" ? 14 : 30;
  start.setDate(start.getDate() - (dayCount - 1));
  return start.getTime();
}

function localDayKey(date: Date): string {
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}

function effectiveBreakdownTokens(
  breakdown: {
    totalTokens?: number;
    inputTokens?: number;
    cachedInputTokens?: number;
    outputTokens?: number;
  },
): number {
  const inputTokens = tokenCount(breakdown.inputTokens);
  const outputTokens = tokenCount(breakdown.outputTokens);
  if (inputTokens === 0 && outputTokens === 0) {
    return tokenCount(breakdown.totalTokens);
  }
  return addTokenCount(
    Math.max(0, inputTokens - tokenCount(breakdown.cachedInputTokens)),
    outputTokens,
  );
}

function tokenCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(value)))
    : 0;
}

function addTokenCount(left: number, right: unknown): number {
  return Math.min(Number.MAX_SAFE_INTEGER, tokenCount(left) + tokenCount(right));
}

function buildSessionUsageRow(
  session: RemoteSession,
  ledger: UsageLedgerSession | undefined,
  token: SessionTokenUsageSnapshot | undefined,
): SessionUsageRow {
  const rawTokens = Math.max(
    0,
    Math.trunc(token?.totalTokens ?? ledger?.rawTotalTokens ?? ledger?.totalTokens ?? 0),
  );
  const effectiveTokens = Math.max(
    0,
    Math.trunc(ledger?.totalTokens ?? effectiveTokensFromSnapshot(token) ?? rawTokens),
  );

  return {
    session,
    ledger,
    token,
    rawTokens,
    effectiveTokens,
    lastRawTokens: Math.max(
      0,
      Math.trunc(token?.lastTokens ?? ledger?.rawLastTokens ?? ledger?.lastTokens ?? 0),
    ),
    lastEffectiveTokens: Math.max(
      0,
      Math.trunc(
        ledger?.lastTokens
          ?? effectiveLastTokensFromSnapshot(token)
          ?? token?.lastTokens
          ?? 0,
      ),
    ),
  };
}

function buildTokenBreakdown(rows: SessionUsageRow[]): ConsoleTokenBreakdown {
  const rawTotalTokens = sum(rows, (row) => row.rawTokens);
  const effectiveTotalTokens = sum(rows, (row) => row.effectiveTokens);
  const inputTokens = sum(rows, (row) => row.token?.totalInputTokens ?? 0);
  const cachedInputTokens = sum(
    rows,
    (row) => row.token?.totalCachedInputTokens ?? 0,
  );

  return {
    rawTotalTokens,
    effectiveTotalTokens,
    inputTokens,
    cachedInputTokens,
    outputTokens: sum(rows, (row) => row.token?.totalOutputTokens ?? 0),
    reasoningOutputTokens: sum(
      rows,
      (row) => row.token?.totalReasoningOutputTokens ?? 0,
    ),
    lastRawTokens: sum(rows, (row) => row.lastRawTokens),
    lastEffectiveTokens: sum(rows, (row) => row.lastEffectiveTokens),
    cacheHitRate: percent(cachedInputTokens, inputTokens),
  };
}

function buildTrend(
  snapshot: UsageLedgerSnapshot,
  period: ConsoleUsagePeriod,
  now: Date,
): ConsoleUsageTrendPoint[] {
  const rawBuckets = bucketEntries(snapshot.rawHourlyBuckets ?? snapshot.hourlyBuckets ?? {});
  const effectiveBuckets = bucketEntries(snapshot.hourlyBuckets ?? {});
  const points = emptyTrendPoints(rawBuckets, period, now);
  const pointMap = new Map(points.map((point) => [point.key, point]));
  const startMs = trendStartMs(rawBuckets, period, now);

  for (const bucket of rawBuckets) {
    if (bucket.time < startMs) {
      continue;
    }
    const key = trendKey(bucket.time, period);
    const point = pointMap.get(key);
    if (point) {
      point.rawTokens += bucket.tokens;
    }
  }

  for (const bucket of effectiveBuckets) {
    if (bucket.time < startMs) {
      continue;
    }
    const key = trendKey(bucket.time, period);
    const point = pointMap.get(key);
    if (point) {
      point.effectiveTokens += bucket.tokens;
    }
  }

  return [...pointMap.values()];
}

function emptyTrendPoints(
  rawBuckets: Array<{ time: number; tokens: number }>,
  period: ConsoleUsagePeriod,
  now: Date,
): ConsoleUsageTrendPoint[] {
  if (period === "today") {
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const points: ConsoleUsageTrendPoint[] = [];
    for (let hour = 0; hour <= now.getHours(); hour += 1) {
      const date = new Date(todayStart);
      date.setHours(hour, 0, 0, 0);
      points.push({
        key: trendKey(date.getTime(), period),
        label: `${date.getHours()}:00`,
        rawTokens: 0,
        effectiveTokens: 0,
      });
    }
    return points;
  }

  const dayCount = period === "7d" ? 7 : period === "14d" ? 14 : period === "30d" ? 30 : 0;
  if (dayCount > 0) {
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const points: ConsoleUsageTrendPoint[] = [];
    for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
      const date = new Date(today);
      date.setDate(date.getDate() - offset);
      points.push(dayTrendPoint(date));
    }
    return points;
  }

  const firstTime = rawBuckets[0]?.time;
  if (!Number.isFinite(firstTime)) {
    return [];
  }
  const first = new Date(firstTime ?? now.getTime());
  first.setHours(0, 0, 0, 0);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const points: ConsoleUsageTrendPoint[] = [];
  for (let time = first.getTime(); time <= today.getTime(); time += 24 * 60 * 60 * 1000) {
    points.push(dayTrendPoint(new Date(time)));
  }
  return points;
}

function dayTrendPoint(date: Date): ConsoleUsageTrendPoint {
  return {
    key: trendKey(date.getTime(), "7d"),
    label: `${date.getMonth() + 1}/${date.getDate()}`,
    rawTokens: 0,
    effectiveTokens: 0,
  };
}

function trendStartMs(
  rawBuckets: Array<{ time: number; tokens: number }>,
  period: ConsoleUsagePeriod,
  now: Date,
): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  if (period === "today") {
    return today.getTime();
  }
  if (period === "all") {
    return rawBuckets[0]?.time ?? Number.NEGATIVE_INFINITY;
  }
  const days = period === "7d" ? 7 : period === "14d" ? 14 : 30;
  today.setDate(today.getDate() - (days - 1));
  return today.getTime();
}

function trendKey(time: number, period: ConsoleUsagePeriod): string {
  const date = new Date(time);
  if (period === "today") {
    date.setMinutes(0, 0, 0);
    return date.toISOString();
  }
  date.setHours(0, 0, 0, 0);
  return [
    date.getFullYear(),
    `${date.getMonth() + 1}`.padStart(2, "0"),
    `${date.getDate()}`.padStart(2, "0"),
  ].join("-");
}

function bucketEntries(buckets: Record<string, number>): Array<{ time: number; tokens: number }> {
  return Object.entries(buckets)
    .map(([hour, tokens]) => ({
      time: Date.parse(hour),
      tokens: Math.max(0, Math.trunc(tokens || 0)),
    }))
    .filter((entry) => Number.isFinite(entry.time))
    .sort((left, right) => left.time - right.time);
}

function buildRankings(rows: SessionUsageRow[]): ConsoleUsageRankings {
  const sessions = rows.map((row): ConsoleUsageRankingRow => ({
    id: row.session.id,
    label: displayTitle(row.session),
    sublabel: workspaceName(row.session.workspacePath),
    count: 1,
    rawTokens: row.rawTokens,
    effectiveTokens: row.effectiveTokens,
  }));
  const workspaces = new Map<string, ConsoleUsageRankingRow>();
  const providers = new Map<string, ConsoleUsageRankingRow>();
  const models = new Map<string, ConsoleUsageRankingRow>();

  for (const row of rows) {
    addRanking(
      workspaces,
      row.session.workspacePath,
      workspaceName(row.session.workspacePath),
      row.session.workspacePath,
      row,
    );
    const provider = row.session.provider ?? "unknown";
    addRanking(providers, provider, provider, "provider", row);
    const model = row.session.modelLabel || row.session.modelOverride || "未记录模型";
    addRanking(models, model, model, providerLabel(row.session.provider), row);
  }

  return {
    sessions: sortRankings(sessions),
    workspaces: sortRankings([...workspaces.values()]),
    providers: sortRankings([...providers.values()]),
    models: sortRankings([...models.values()]),
  };
}

function addRanking(
  map: Map<string, ConsoleUsageRankingRow>,
  id: string,
  label: string,
  sublabel: string,
  row: SessionUsageRow,
): void {
  const existing = map.get(id);
  if (existing) {
    existing.count += 1;
    existing.rawTokens += row.rawTokens;
    existing.effectiveTokens += row.effectiveTokens;
    return;
  }
  map.set(id, {
    id,
    label,
    sublabel,
    count: 1,
    rawTokens: row.rawTokens,
    effectiveTokens: row.effectiveTokens,
  });
}

function buildContextPressure(rows: SessionUsageRow[]): ConsoleContextPressureRow[] {
  return rows
    .map((row): ConsoleContextPressureRow | undefined => {
      const modelContextWindow = Math.max(0, Math.trunc(row.token?.modelContextWindow ?? 0));
      if (modelContextWindow <= 0 || row.rawTokens <= 0) {
        return undefined;
      }
      const usedPercent = percent(row.rawTokens, modelContextWindow);
      return {
        sessionId: row.session.id,
        title: displayTitle(row.session),
        workspacePath: row.session.workspacePath,
        modelLabel: row.session.modelLabel || row.session.modelOverride || "",
        totalTokens: row.rawTokens,
        modelContextWindow,
        usedPercent,
        tone: usedPercent >= 90 ? "risk" : usedPercent >= 70 ? "attention" : "ok",
      };
    })
    .filter((row): row is ConsoleContextPressureRow => Boolean(row))
    .sort((left, right) => right.usedPercent - left.usedPercent || right.totalTokens - left.totalTokens);
}

function effectiveTokensFromSnapshot(
  token: SessionTokenUsageSnapshot | undefined,
): number | undefined {
  if (!token) {
    return undefined;
  }
  return Math.max(0, token.totalInputTokens - token.totalCachedInputTokens)
    + token.totalOutputTokens;
}

function effectiveLastTokensFromSnapshot(
  token: SessionTokenUsageSnapshot | undefined,
): number | undefined {
  if (!token) {
    return undefined;
  }
  return Math.max(0, token.lastInputTokens - token.lastCachedInputTokens)
    + token.lastOutputTokens;
}

function sortRankings(rows: ConsoleUsageRankingRow[], limit = 10): ConsoleUsageRankingRow[] {
  return rows
    .sort((left, right) => (
      right.rawTokens - left.rawTokens
      || right.effectiveTokens - left.effectiveTokens
      || right.count - left.count
      || left.label.localeCompare(right.label)
    ))
    .slice(0, limit);
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim()
    || session.latestPrompt?.trim()
    || session.title
    || session.prompt
    || session.id;
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function providerLabel(provider: SessionProvider | undefined): string {
  return provider ?? "unknown";
}

function sum<T>(items: T[], read: (item: T) => number): number {
  return items.reduce((total, item) => total + Math.max(0, Math.trunc(read(item) || 0)), 0);
}

function percent(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return Math.round((value / total) * 1000) / 10;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}
