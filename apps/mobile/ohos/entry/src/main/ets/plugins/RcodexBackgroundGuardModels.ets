export const CONNECTION_MODE_AUTO_LAN = 'autoLan';
export const CONNECTION_MODE_PRIMARY_ONLY = 'primaryOnly';
export const CONNECTION_MODE_LAN_ONLY = 'lanOnly';

interface GuardCountsPayload {
  running?: number;
  waitingApproval?: number;
  pendingInput?: number;
}

interface GuardSessionPayload {
  id?: string;
  title?: string;
  statusLabel?: string;
  activitySummary?: string;
  pendingSummary?: string;
}

interface GuardSummaryPayload {
  gatewayName?: string;
  timestamp?: string;
  counts?: GuardCountsPayload;
  primarySession?: GuardSessionPayload;
}

export class BackgroundGuardAuthConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly lanBaseUrl: string | null;
  readonly connectionMode: string;

  constructor(
    baseUrl: string,
    token: string,
    lanBaseUrl: string | null,
    connectionMode: string,
  ) {
    this.baseUrl = baseUrl;
    this.token = token;
    this.lanBaseUrl = lanBaseUrl;
    this.connectionMode = connectionMode;
  }

  identity(): string {
    return [
      this.baseUrl,
      this.lanBaseUrl ?? '',
      this.connectionMode,
      this.token,
    ].join('\u0000');
  }
}

export class GuardSnapshot {
  readonly gatewayName: string;
  readonly primarySessionId: string;
  readonly primaryTitle: string;
  readonly statusLabel: string;
  readonly activitySummary: string;
  readonly pendingSummary: string;
  readonly pendingApprovalCount: number;
  readonly pendingInputCount: number;
  readonly pendingTotal: number;
  readonly runningCount: number;
  readonly timestamp: string;

  constructor(
    gatewayName: string,
    primarySessionId: string,
    primaryTitle: string,
    statusLabel: string,
    activitySummary: string,
    pendingSummary: string,
    pendingApprovalCount: number,
    pendingInputCount: number,
    pendingTotal: number,
    runningCount: number,
    timestamp: string,
  ) {
    this.gatewayName = gatewayName;
    this.primarySessionId = primarySessionId;
    this.primaryTitle = primaryTitle;
    this.statusLabel = statusLabel;
    this.activitySummary = activitySummary;
    this.pendingSummary = pendingSummary;
    this.pendingApprovalCount = pendingApprovalCount;
    this.pendingInputCount = pendingInputCount;
    this.pendingTotal = pendingTotal;
    this.runningCount = runningCount;
    this.timestamp = timestamp;
  }

  get hasActiveWork(): boolean {
    return this.pendingTotal > 0 || this.runningCount > 0;
  }

  get isRunningLike(): boolean {
    return this.statusLabel === '准备执行' ||
      this.statusLabel === '执行中' ||
      this.statusLabel === '等待授权';
  }

  static fromJson(body: string): GuardSnapshot {
    const payload = JSON.parse(body) as GuardSummaryPayload;
    const counts = payload.counts;
    const session = payload.primarySession;
    const waitingApproval = GuardSnapshot.safeCount(counts?.waitingApproval);
    const pendingInput = GuardSnapshot.safeCount(counts?.pendingInput);
    return new GuardSnapshot(
      GuardSnapshot.safeText(payload.gatewayName, 64, 'rCoding'),
      GuardSnapshot.safeText(session?.id, 128),
      GuardSnapshot.safeText(session?.title, 48),
      GuardSnapshot.safeText(session?.statusLabel, 32),
      GuardSnapshot.safeText(session?.activitySummary, 120),
      GuardSnapshot.safeText(session?.pendingSummary, 120),
      waitingApproval,
      pendingInput,
      waitingApproval + pendingInput,
      GuardSnapshot.safeCount(counts?.running),
      GuardSnapshot.safeText(payload.timestamp, 64),
    );
  }

  private static safeCount(value: number | undefined): number {
    if (value == null || value <= 0) {
      return 0;
    }
    return Math.floor(value);
  }

  private static safeText(
    value: string | undefined,
    maxLength: number,
    fallback: string = '',
  ): string {
    const normalized = value?.replace(/\s+/g, ' ').trim() ?? '';
    if (normalized.length === 0) {
      return fallback;
    }
    return normalized.substring(0, maxLength);
  }
}

export class BackgroundGuardClientError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'BackgroundGuardClientError';
    this.code = code;
  }
}

export class ConsecutiveFailurePolicy {
  private readonly threshold: number;
  private failures: number = 0;

  constructor(threshold: number = 3) {
    this.threshold = Math.max(1, threshold);
  }

  recordFailure(): boolean {
    this.failures += 1;
    return this.failures >= this.threshold;
  }

  recordSuccess(): void {
    this.failures = 0;
  }

  reset(): void {
    this.failures = 0;
  }
}

export function normalizeBackgroundGuardBaseUrl(value: string): string {
  let normalized = value.trim();
  while (normalized.endsWith('/')) {
    normalized = normalized.substring(0, normalized.length - 1);
  }
  return normalized;
}

export function backgroundGuardSummaryCandidates(
  config: BackgroundGuardAuthConfig,
  lanReachable: boolean,
): string[] {
  const candidates: string[] = [];
  const primary = normalizeBackgroundGuardBaseUrl(config.baseUrl);
  const lan = config.lanBaseUrl == null
    ? ''
    : normalizeBackgroundGuardBaseUrl(config.lanBaseUrl);

  if (config.connectionMode === CONNECTION_MODE_PRIMARY_ONLY) {
    candidates.push(primary);
  } else if (config.connectionMode === CONNECTION_MODE_LAN_ONLY) {
    if (lan.length === 0) {
      throw new BackgroundGuardClientError('missing_lan_base_url');
    }
    candidates.push(lan);
  } else {
    if (lanReachable && lan.length > 0) {
      candidates.push(lan);
    }
    candidates.push(primary);
  }

  const unique: string[] = [];
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    if (candidate.length > 0 && unique.indexOf(candidate) < 0) {
      unique.push(candidate);
    }
  }
  return unique;
}

export function shouldTryNextBackgroundGuardEndpoint(error: Error): boolean {
  return !(error instanceof BackgroundGuardClientError &&
    error.code === 'unauthorized');
}
