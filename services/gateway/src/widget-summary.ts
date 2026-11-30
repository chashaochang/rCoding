import type { ApprovalRequest } from "./approval.js";
import type { InputRequest } from "./input-request.js";
import type { ServerMessage, SessionOutputPayload } from "./protocol.js";
import type { RemoteSession, SessionStatus } from "./session.js";
import type { SessionTimelineEntry } from "./session-history.js";
import type { UsageLedgerSummary } from "./usage-ledger.js";
import type { WeatherSummary } from "./weather-service.js";

export interface WidgetSessionSummary {
  id: string;
  title: string;
  workspacePath: string;
  workspaceName: string;
  status: SessionStatus;
  statusLabel: string;
  provider?: string;
  modelLabel?: string;
  lastActivityAt: string;
  activitySummary: string;
  pendingApprovalCount: number;
  pendingInputCount: number;
  pendingSummary: string;
  tokenUsage?: WidgetTokenUsage;
}

export interface WidgetTokenUsage {
  totalTokens: number;
  lastTokens: number;
  modelContextWindow: number;
  updatedAt: string;
}

export interface WidgetTokenTrendPoint {
  hour: string;
  tokens: number;
}

export interface WidgetOverlaySessionSummary {
  id: string;
  title: string;
  status: SessionStatus;
  lastActivityAt: string;
  resultMarker?: string;
}

export interface WidgetSummary {
  gatewayName: string;
  gatewayVersion: string;
  timestamp: string;
  clock: WidgetClockSummary;
  weather: WeatherSummary;
  auth: {
    authorized: true;
  };
  counts: {
    sessions: number;
    running: number;
    waitingApproval: number;
    pendingInput: number;
    completed: number;
    failed: number;
    cancelled: number;
    resumable: number;
  };
  primarySession: WidgetSessionSummary | null;
  overlaySessions: WidgetOverlaySessionSummary[];
  tokenTrend: {
    windowHours: number;
    totalTokens: number;
    sevenDayTokens: number;
    todayTokens: number;
    lastHourTokens: number;
    peakHourlyTokens: number;
    points: WidgetTokenTrendPoint[];
  };
}

export interface WidgetClockSummary {
  timestamp: string;
  timezone: string;
  localTime: string;
  dateLabel: string;
  weekdayLabel: string;
}

export interface BuildWidgetSummaryInput {
  gatewayName: string;
  gatewayVersion: string;
  now?: Date;
  sessions: RemoteSession[];
  listApprovals: (sessionId: string) => ApprovalRequest[];
  listInputRequests: (sessionId: string) => InputRequest[];
  listEvents: (sessionId: string) => SessionTimelineEntry[];
  usageLedger?: UsageLedgerSummary;
  clockTimezone?: string;
  weather?: WeatherSummary;
}

interface DecoratedSession {
  session: RemoteSession;
  pendingApprovals: ApprovalRequest[];
  pendingInputs: InputRequest[];
  events: SessionTimelineEntry[];
  tokenUsage?: WidgetTokenUsage;
}

const OVERLAY_SESSION_LIMIT = 12;
const OVERLAY_RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;

export function buildWidgetSummary(input: BuildWidgetSummaryInput): WidgetSummary {
  const now = input.now ?? new Date();
  // 桌面小组件面向“当前可处理任务”，隐藏任务不参与计数，避免归档任务重新出现在桌面。
  const visibleSessions = input.sessions.filter((session) => !session.hiddenAt);
  const lightweightSessions = visibleSessions.map((session) => decorateSession(input, session, []));
  const selectedPrimarySession = selectPrimarySession(lightweightSessions);
  const decoratedSessions = lightweightSessions.map((item) => {
    if (item.session.id !== selectedPrimarySession?.session.id) {
      return item;
    }
    // 小组件只展示主会话最新动态，避免总览轮询扫描所有会话历史。
    return decorateSession(input, item.session, input.listEvents(item.session.id));
  });
  const primarySession = decoratedSessions.find((item) => item.session.id === selectedPrimarySession?.session.id);
  const trend = input.usageLedger
    ? tokenTrendFromLedger(input.usageLedger)
    : buildTokenTrend(decoratedSessions, now);
  const overlaySessions = buildOverlaySessions(lightweightSessions, now);

  return {
    gatewayName: input.gatewayName,
    gatewayVersion: input.gatewayVersion,
    timestamp: now.toISOString(),
    clock: buildClockSummary(now, input.clockTimezone),
    weather: input.weather ?? emptyWeatherSummary(),
    auth: {
      authorized: true,
    },
    counts: {
      sessions: visibleSessions.length,
      running: visibleSessions.filter((session) => session.status === "running" || session.status === "starting").length,
      waitingApproval: decoratedSessions.reduce((total, item) => total + item.pendingApprovals.length, 0),
      pendingInput: decoratedSessions.reduce((total, item) => total + item.pendingInputs.length, 0),
      completed: visibleSessions.filter((session) => session.status === "completed").length,
      failed: visibleSessions.filter((session) => session.status === "failed").length,
      cancelled: visibleSessions.filter((session) => session.status === "cancelled").length,
      resumable: visibleSessions.filter((session) => session.canResume && session.resumeStatus === "resumable").length,
    },
    primarySession: primarySession ? toWidgetSessionSummary(primarySession) : null,
    overlaySessions,
    tokenTrend: trend,
  };
}

function buildOverlaySessions(
  sessions: DecoratedSession[],
  now: Date,
): WidgetOverlaySessionSummary[] {
  return sessions
    .map((item) => ({ item, activityAt: Date.parse(lastActivityAt(item.session)) }))
    .filter(({ item, activityAt }) => {
      if (isOverlayActive(item)) {
        return true;
      }
      const elapsed = now.getTime() - activityAt;
      return Number.isFinite(activityAt) && elapsed >= 0 && elapsed <= OVERLAY_RECENT_WINDOW_MS;
    })
    .sort((left, right) => (
      Number(isOverlayActive(right.item)) - Number(isOverlayActive(left.item))
      || right.activityAt - left.activityAt
    ))
    .slice(0, OVERLAY_SESSION_LIMIT)
    .map(({ item }) => {
      const marker = sessionResultMarker(item.session);
      return {
        id: item.session.id,
        title: displayTitle(item.session),
        status: item.session.status,
        lastActivityAt: lastActivityAt(item.session),
        ...(marker ? { resultMarker: marker } : {}),
      };
    });
}

function isOverlayActive(item: DecoratedSession): boolean {
  return item.pendingApprovals.length > 0
    || item.pendingInputs.length > 0
    || item.session.status === "waiting-approval"
    || item.session.status === "starting"
    || item.session.status === "running";
}

function sessionResultMarker(session: RemoteSession): string | undefined {
  if (session.status !== "completed" && session.status !== "failed") {
    return undefined;
  }
  const timestamp = session.lastTurnFinishedAt || session.finishedAt || session.lastUpdatedAt;
  return timestamp ? `${session.status}:${timestamp}` : undefined;
}

function buildClockSummary(now: Date, timezone: string | undefined): WidgetClockSummary {
  const safeTimeZone = normalizeTimeZone(timezone);
  return {
    timestamp: now.toISOString(),
    timezone: safeTimeZone,
    localTime: formatInTimeZone(now, safeTimeZone, {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
    dateLabel: formatInTimeZone(now, safeTimeZone, {
      month: "long",
      day: "numeric",
    }),
    weekdayLabel: formatInTimeZone(now, safeTimeZone, {
      weekday: "long",
    }),
  };
}

function emptyWeatherSummary(): WeatherSummary {
  return {
    configured: false,
    city: "",
    displayName: "",
    conditionLabel: "天气待配置",
    stale: false,
  };
}

function normalizeTimeZone(timezone: string | undefined): string {
  const candidate = timezone?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    Intl.DateTimeFormat("zh-CN", { timeZone: candidate }).format(new Date());
    return candidate;
  } catch {
    return "UTC";
  }
}

function formatInTimeZone(now: Date, timezone: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: timezone,
    ...options,
  }).format(now);
}

function tokenTrendFromLedger(ledger: UsageLedgerSummary): WidgetSummary["tokenTrend"] {
  return {
    windowHours: ledger.points.length,
    totalTokens: ledger.totalTokens,
    sevenDayTokens: ledger.sevenDayTokens,
    todayTokens: ledger.todayTokens,
    lastHourTokens: ledger.lastHourTokens,
    peakHourlyTokens: ledger.peakHourlyTokens,
    points: ledger.points,
  };
}

function decorateSession(
  input: BuildWidgetSummaryInput,
  session: RemoteSession,
  events: SessionTimelineEntry[],
): DecoratedSession {
  return {
    session,
    pendingApprovals: input.listApprovals(session.id).filter((approval) => approval.status === "pending"),
    pendingInputs: input.listInputRequests(session.id).filter((request) => request.status === "pending"),
    events,
    tokenUsage: extractLatestTokenUsage(events),
  };
}

function selectPrimarySession(sessions: DecoratedSession[]): DecoratedSession | undefined {
  return [...sessions].sort((left, right) => (
    sessionPriority(right) - sessionPriority(left)
    || Date.parse(lastActivityAt(right.session)) - Date.parse(lastActivityAt(left.session))
  ))[0];
}

function sessionPriority(item: DecoratedSession): number {
  // 优先级保持产品语义：待处理 > 执行中 > 可继续 > 最近结果。
  // 不使用伪进度，避免小组件给出不可靠的百分比感知。
  if (item.pendingApprovals.length > 0 || item.pendingInputs.length > 0 || item.session.status === "waiting-approval") {
    return 50;
  }
  if (item.session.status === "running" || item.session.status === "starting") {
    return 40;
  }
  if (item.session.canResume && item.session.resumeStatus === "resumable") {
    return 30;
  }
  if (item.session.status === "completed") {
    return 20;
  }
  if (item.session.status === "failed" || item.session.status === "cancelled") {
    return 10;
  }
  return 0;
}

function toWidgetSessionSummary(item: DecoratedSession): WidgetSessionSummary {
  return {
    id: item.session.id,
    title: displayTitle(item.session),
    workspacePath: item.session.workspacePath,
    workspaceName: workspaceName(item.session.workspacePath),
    status: item.session.status,
    statusLabel: statusLabel(item),
    provider: item.session.provider,
    modelLabel: item.session.modelLabel,
    lastActivityAt: lastActivityAt(item.session),
    activitySummary: activitySummary(item),
    pendingApprovalCount: item.pendingApprovals.length,
    pendingInputCount: item.pendingInputs.length,
    pendingSummary: pendingSummary(item),
    tokenUsage: item.tokenUsage,
  };
}

function displayTitle(session: RemoteSession): string {
  return session.displayName?.trim() || session.latestPrompt?.trim() || session.title;
}

function workspaceName(workspacePath: string): string {
  const parts = workspacePath.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? workspacePath;
}

function statusLabel(item: DecoratedSession): string {
  if (item.pendingApprovals.length > 0 || item.pendingInputs.length > 0 || item.session.status === "waiting-approval") {
    return "待处理";
  }

  switch (item.session.status) {
    case "starting":
      return "准备执行";
    case "running":
      return "执行中";
    case "completed":
      return "已完成";
    case "failed":
      return "执行失败";
    case "cancelled":
      return "已取消";
  }
}

function pendingSummary(item: DecoratedSession): string {
  const approval = item.pendingApprovals[0];
  if (approval) {
    return `需要授权：${truncate(approval.summary || approval.command || "待处理操作", 48)}`;
  }

  const input = item.pendingInputs[0];
  if (input) {
    return `需要输入：${truncate(input.summary || input.questions[0]?.question || "待补充信息", 48)}`;
  }

  return "";
}

function activitySummary(item: DecoratedSession): string {
  const pending = pendingSummary(item);
  if (pending.length > 0) {
    return pending;
  }

  const latestActivity = extractLatestActivitySummary(item);
  if (latestActivity.length > 0) {
    return latestActivity;
  }

  return workspaceName(item.session.workspacePath);
}

function extractLatestActivitySummary(item: DecoratedSession): string {
  for (const entry of [...item.events].reverse()) {
    const message = entry.message;
    if (message.type !== "session-output") {
      continue;
    }
    const payload = message.payload as SessionOutputPayload;
    const jsonPayload = payload.jsonPayload ?? {};

    if (payload.eventType === "item/agentMessage/delta") {
      const text = readText(jsonPayload.delta) || readText(payload.chunk);
      if (text.length > 0) {
        return `最新回复：${truncate(text, 56)}`;
      }
    }

    if (payload.eventType === "item/commandExecution/outputDelta") {
      const text = readText(jsonPayload.delta) || readText(payload.chunk);
      if (text.length > 0) {
        return `命令输出：${truncate(text, 56)}`;
      }
    }

    if (payload.eventType === "turn/diff/updated") {
      return "代码变更已更新";
    }

    if (payload.eventType === "thread/status/changed") {
      const status = readText(jsonPayload.status);
      if (status.length > 0) {
        return `状态：${truncate(status, 56)}`;
      }
    }

    if (payload.eventType !== "item/completed") {
      continue;
    }
    const completedItem = jsonPayload.item;
    if (!isRecord(completedItem) || completedItem.type !== "agentMessage") {
      if (isRecord(completedItem) && completedItem.type === "commandExecution") {
        const command = readText(completedItem.command);
        if (command.length > 0) {
          return `命令完成：${truncate(command, 56)}`;
        }
      }
      continue;
    }
    const text = readText(completedItem.text);
    if (text.length > 0) {
      return `最新回复：${truncate(text, 56)}`;
    }
  }
  return "";
}

function readText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function lastActivityAt(session: RemoteSession): string {
  return session.lastUpdatedAt || session.lastTurnFinishedAt || session.lastTurnStartedAt || session.createdAt;
}

function truncate(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, Math.max(0, maxLength - 1))}…`;
}

function buildTokenTrend(sessions: DecoratedSession[], now: Date): WidgetSummary["tokenTrend"] {
  const windowHours = 12;
  const startMs = floorToHour(now).getTime() - (windowHours - 1) * 60 * 60 * 1000;
  const buckets = new Map<number, number>();
  for (let index = 0; index < windowHours; index += 1) {
    buckets.set(startMs + index * 60 * 60 * 1000, 0);
  }

  let totalTokens = 0;

  for (const session of sessions) {
    const usages = extractTokenUsageSeries(session.events);
    if (usages.length > 0) {
      totalTokens += usages.at(-1)?.totalTokens ?? 0;
    }

    for (const current of usages) {
      // 桌面小组件展示“最近处理强度”，优先使用 app-server 暴露的 last.totalTokens。
      // totalTokens 是长会话累计值，直接差分会在压缩/恢复后放大成不适合桌面的异常峰值。
      const increment = Math.max(0, current.lastTokens);
      const bucket = floorToHour(new Date(current.updatedAt)).getTime();
      if (buckets.has(bucket)) {
        buckets.set(bucket, (buckets.get(bucket) ?? 0) + increment);
      }
    }
  }

  const points = [...buckets.entries()].map(([hour, tokens]) => ({
    hour: new Date(hour).toISOString(),
    tokens,
  }));
  const lastHourTokens = points.at(-1)?.tokens ?? 0;
  const peakHourlyTokens = points.reduce((max, point) => Math.max(max, point.tokens), 0);
  const todayStart = new Date(now);
  todayStart.setHours(0, 0, 0, 0);
  const todayTokens = points
    .filter((point) => Date.parse(point.hour) >= todayStart.getTime())
    .reduce((total, point) => total + point.tokens, 0);

  return {
    windowHours,
    totalTokens,
    sevenDayTokens: totalTokens,
    todayTokens,
    lastHourTokens,
    peakHourlyTokens,
    points,
  };
}

function extractLatestTokenUsage(entries: SessionTimelineEntry[]): WidgetTokenUsage | undefined {
  return extractTokenUsageSeries(entries).at(-1);
}

function extractTokenUsageSeries(entries: SessionTimelineEntry[]): WidgetTokenUsage[] {
  return entries
    .map((entry) => tokenUsageFromMessage(entry.message))
    .filter((usage): usage is WidgetTokenUsage => usage !== undefined)
    .sort((left, right) => Date.parse(left.updatedAt) - Date.parse(right.updatedAt));
}

function tokenUsageFromMessage(message: ServerMessage): WidgetTokenUsage | undefined {
  if (message.type !== "session-output") {
    return undefined;
  }

  const payload = message.payload as SessionOutputPayload;
  if (payload.eventType !== "thread/tokenUsage/updated") {
    return undefined;
  }

  const tokenUsage = payload.jsonPayload?.tokenUsage;
  if (!isRecord(tokenUsage)) {
    return undefined;
  }

  const total = isRecord(tokenUsage.total) ? tokenUsage.total : {};
  const last = isRecord(tokenUsage.turnUsage)
    ? tokenUsage.turnUsage
    : isRecord(tokenUsage.last)
      ? tokenUsage.last
      : {};
  return {
    // 小组件文案里的“当前 / 本轮”应该贴近 app-server 原始用量。
    // cachedInputTokens 只能说明缓存命中，不应该把长会话的本轮消耗压成几百 token。
    totalTokens: rawTokens(total),
    lastTokens: rawTokens(last),
    modelContextWindow: readInt(tokenUsage.modelContextWindow),
    updatedAt: message.timestamp,
  };
}

function floorToHour(date: Date): Date {
  const copy = new Date(date);
  copy.setMinutes(0, 0, 0);
  return copy;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  return Number.parseInt(value?.toString() ?? "", 10) || 0;
}

function rawTokens(usage: Record<string, unknown>): number {
  const explicitTotal = readInt(usage.totalTokens);
  if (explicitTotal > 0) {
    return explicitTotal;
  }

  const inputTokens = readInt(usage.inputTokens);
  const outputTokens = readInt(usage.outputTokens);
  return Math.max(0, inputTokens) + Math.max(0, outputTokens);
}
