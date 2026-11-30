import type { RelaySqlClient, RelaySqlTransaction } from "./database.js";
import type { GatewayTrafficDelta } from "./registry-store.js";

type MetricGranularity = "hour" | "day";

/** 只进入时间桶的细粒度质量指标，不累加到单个 Gateway 的累计计数。 */
export interface RelayQualityDelta {
  status2xx?: number;
  status3xx?: number;
  status4xx?: number;
  status5xx?: number;
  timeoutCount?: number;
  offlineCount?: number;
  latencySumMs?: number;
  latencyLt100ms?: number;
  latencyLt1s?: number;
  latencyLt5s?: number;
  latencyGe5s?: number;
  wsClosedCount?: number;
  wsDurationSumS?: number;
  gatewayConnects?: number;
}

const QUALITY_KEYS = [
  "status2xx",
  "status3xx",
  "status4xx",
  "status5xx",
  "timeoutCount",
  "offlineCount",
  "latencySumMs",
  "latencyLt100ms",
  "latencyLt1s",
  "latencyLt5s",
  "latencyGe5s",
  "wsClosedCount",
  "wsDurationSumS",
  "gatewayConnects",
] as const satisfies readonly (keyof RelayQualityDelta)[];

/** 数据库列名与内存字段一一对应；顺序决定 INSERT 参数顺序。 */
export const QUALITY_COLUMNS: Record<(typeof QUALITY_KEYS)[number], string> = {
  status2xx: "status_2xx",
  status3xx: "status_3xx",
  status4xx: "status_4xx",
  status5xx: "status_5xx",
  timeoutCount: "timeout_count",
  offlineCount: "offline_count",
  latencySumMs: "latency_sum_ms",
  latencyLt100ms: "latency_lt_100ms",
  latencyLt1s: "latency_lt_1s",
  latencyLt5s: "latency_lt_5s",
  latencyGe5s: "latency_ge_5s",
  wsClosedCount: "ws_closed_count",
  wsDurationSumS: "ws_duration_sum_s",
  gatewayConnects: "gateway_connects",
};

/** 把一次 HTTP 转发结果换算成状态码与耗时分档。 */
export function httpQualityDelta(statusCode: number, latencyMs: number): RelayQualityDelta {
  const delta: RelayQualityDelta = { latencySumMs: Math.max(0, Math.round(latencyMs)) };
  if (statusCode >= 500) delta.status5xx = 1;
  else if (statusCode >= 400) delta.status4xx = 1;
  else if (statusCode >= 300) delta.status3xx = 1;
  else delta.status2xx = 1;
  if (latencyMs < 100) delta.latencyLt100ms = 1;
  else if (latencyMs < 1_000) delta.latencyLt1s = 1;
  else if (latencyMs < 5_000) delta.latencyLt5s = 1;
  else delta.latencyGe5s = 1;
  return delta;
}

interface MetricBucket extends Required<GatewayTrafficDelta>, Required<RelayQualityDelta> {
  granularity: MetricGranularity;
  bucketStart: string;
  peakOnlineGateways: number;
  peakAppWebSockets: number;
}

interface GatewayUpdate {
  gatewayId: string;
  lastConnectedAt: string;
  lastActiveAt: string;
  gatewayVersion: string;
}

export interface RelayConcurrencySnapshot {
  onlineGateways: number;
  appWebSockets: number;
}

export interface RelayAnalyticsHealth {
  ok: boolean;
  pendingBuckets: number;
  pendingActivities: number;
  pendingGatewayUpdates: number;
  droppedEvents: number;
  lastFlushError: string | null;
}

export interface RelayAnalyticsStoreOptions {
  flushIntervalMs?: number;
  cleanupIntervalMs?: number;
  maxPendingBuckets?: number;
  maxPendingActivities?: number;
  maxPendingGatewayUpdates?: number;
}

const DEFAULT_FLUSH_INTERVAL_MS = 5_000;
const DEFAULT_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const DEFAULT_MAX_PENDING_BUCKETS = 256;
const DEFAULT_MAX_PENDING_ACTIVITIES = 5_000;
const DEFAULT_MAX_PENDING_GATEWAY_UPDATES = 100;
const CLEANUP_BATCH_SIZE = 1_000;
const HOUR_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
const DAY_RETENTION_MS = 400 * 24 * 60 * 60 * 1_000;

/**
 * Relay 指标先在内存中按时间桶合并，再批量写入 PostgreSQL。
 * 有界 Map 防止数据库长时间不可用时，待写数据持续占用内存。
 */
export class RelayAnalyticsStore {
  private readonly pendingBuckets = new Map<string, MetricBucket>();
  private readonly pendingActivities = new Map<string, {
    gatewayId: string;
    granularity: MetricGranularity;
    bucketStart: string;
  }>();
  private readonly pendingGatewayUpdates = new Map<string, GatewayUpdate>();
  private readonly flushIntervalMs: number;
  private readonly cleanupIntervalMs: number;
  private readonly maxPendingBuckets: number;
  private readonly maxPendingActivities: number;
  private readonly maxPendingGatewayUpdates: number;
  private flushTimer: NodeJS.Timeout | undefined;
  private lastCleanupAt = 0;
  private droppedEvents = 0;
  private lastFlushError: string | null = null;

  constructor(
    private readonly database: RelaySqlClient,
    options: RelayAnalyticsStoreOptions = {},
  ) {
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.cleanupIntervalMs = options.cleanupIntervalMs ?? DEFAULT_CLEANUP_INTERVAL_MS;
    this.maxPendingBuckets = options.maxPendingBuckets ?? DEFAULT_MAX_PENDING_BUCKETS;
    this.maxPendingActivities = options.maxPendingActivities
      ?? DEFAULT_MAX_PENDING_ACTIVITIES;
    this.maxPendingGatewayUpdates = options.maxPendingGatewayUpdates
      ?? DEFAULT_MAX_PENDING_GATEWAY_UPDATES;
  }

  recordGatewayConnected(
    gatewayId: string,
    gatewayVersion: string,
    onlineGateways: number,
    now = new Date(),
  ): void {
    const timestamp = now.toISOString();
    const existing = this.pendingGatewayUpdates.get(gatewayId);
    if (existing) {
      if (timestamp >= existing.lastConnectedAt) {
        existing.lastConnectedAt = timestamp;
        existing.gatewayVersion = gatewayVersion;
      }
      if (timestamp > existing.lastActiveAt) {
        existing.lastActiveAt = timestamp;
      }
    } else if (this.pendingGatewayUpdates.size < this.maxPendingGatewayUpdates) {
      this.pendingGatewayUpdates.set(gatewayId, {
        gatewayId,
        lastConnectedAt: timestamp,
        lastActiveAt: timestamp,
        gatewayVersion,
      });
    } else {
      this.droppedEvents += 1;
    }
    this.recordEvent(gatewayId, {}, {
      onlineGateways,
      appWebSockets: 0,
    }, now, { gatewayConnects: 1 });
  }

  recordAppWebSocketOpened(
    gatewayId: string,
    onlineGateways: number,
    appWebSockets: number,
    now = new Date(),
  ): void {
    this.recordEvent(gatewayId, { websocketCount: 1 }, {
      onlineGateways,
      appWebSockets,
    }, now);
  }

  recordTraffic(
    gatewayId: string,
    delta: GatewayTrafficDelta,
    concurrency: RelayConcurrencySnapshot,
    now = new Date(),
    quality: RelayQualityDelta = {},
  ): void {
    this.recordEvent(gatewayId, delta, concurrency, now, quality);
  }

  /** 质量指标只进时间桶，不算作 Gateway 活跃（例如离线时的失败请求）。 */
  recordQuality(
    quality: RelayQualityDelta,
    concurrency: RelayConcurrencySnapshot,
    now = new Date(),
  ): void {
    this.mergeMetricBuckets({}, concurrency, now, quality);
    this.scheduleFlush();
  }

  recordConcurrency(
    concurrency: RelayConcurrencySnapshot,
    now = new Date(),
  ): void {
    this.mergeMetricBuckets({}, concurrency, now);
    this.scheduleFlush();
  }

  async flush(now = new Date()): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    const shouldCleanup = now.getTime() - this.lastCleanupAt >= this.cleanupIntervalMs;
    if (
      this.pendingBuckets.size === 0
      && this.pendingActivities.size === 0
      && this.pendingGatewayUpdates.size === 0
      && !shouldCleanup
    ) {
      return;
    }

    const buckets = new Map(this.pendingBuckets);
    const activities = new Map(this.pendingActivities);
    const gatewayUpdates = new Map(this.pendingGatewayUpdates);
    this.pendingBuckets.clear();
    this.pendingActivities.clear();
    this.pendingGatewayUpdates.clear();

    try {
      await this.database.transaction(async (transaction) => {
        for (const update of gatewayUpdates.values()) {
          await writeGatewayUpdate(transaction, update);
        }
        for (const bucket of buckets.values()) {
          await writeMetricBucket(transaction, bucket);
        }
        for (const activity of activities.values()) {
          await transaction.query(
            `INSERT INTO relay_gateway_activity (
              gateway_id, granularity, bucket_start
            ) VALUES ($1, $2, $3)
            ON CONFLICT DO NOTHING`,
            [activity.gatewayId, activity.granularity, activity.bucketStart],
          );
        }
        if (shouldCleanup) {
          await cleanupExpiredAnalytics(transaction, now);
        }
      });
      if (shouldCleanup) {
        this.lastCleanupAt = now.getTime();
      }
      this.lastFlushError = null;
    } catch (error) {
      this.mergeFailedBatch(buckets, activities, gatewayUpdates);
      this.lastFlushError = error instanceof Error ? error.message : String(error);
      this.scheduleFlush();
      throw error;
    }
  }

  get health(): RelayAnalyticsHealth {
    return {
      ok: this.lastFlushError === null && this.droppedEvents === 0,
      pendingBuckets: this.pendingBuckets.size,
      pendingActivities: this.pendingActivities.size,
      pendingGatewayUpdates: this.pendingGatewayUpdates.size,
      droppedEvents: this.droppedEvents,
      lastFlushError: this.lastFlushError,
    };
  }

  private recordEvent(
    gatewayId: string,
    delta: GatewayTrafficDelta,
    concurrency: RelayConcurrencySnapshot,
    now: Date,
    quality: RelayQualityDelta = {},
  ): void {
    this.mergeMetricBuckets(delta, concurrency, now, quality);
    for (const granularity of ["hour", "day"] as const) {
      const bucketStart = bucketStartFor(now, granularity);
      const activityKey = `${gatewayId}:${granularity}:${bucketStart}`;
      if (!this.pendingActivities.has(activityKey)) {
        if (this.pendingActivities.size >= this.maxPendingActivities) {
          this.droppedEvents += 1;
          continue;
        }
        this.pendingActivities.set(activityKey, {
          gatewayId,
          granularity,
          bucketStart,
        });
      }
    }
    this.scheduleFlush();
  }

  private mergeMetricBuckets(
    delta: GatewayTrafficDelta,
    concurrency: RelayConcurrencySnapshot,
    now: Date,
    quality: RelayQualityDelta = {},
  ): void {
    const normalizedDelta = normalizeDelta(delta);
    const normalizedQuality = normalizeQuality(quality);
    for (const granularity of ["hour", "day"] as const) {
      const bucketStart = bucketStartFor(now, granularity);
      const bucketKey = `${granularity}:${bucketStart}`;
      let bucket = this.pendingBuckets.get(bucketKey);
      if (!bucket) {
        if (this.pendingBuckets.size >= this.maxPendingBuckets) {
          this.droppedEvents += 1;
          continue;
        }
        bucket = {
          granularity,
          bucketStart,
          requestCount: 0,
          websocketCount: 0,
          bytesFromApp: 0,
          bytesToApp: 0,
          errorCount: 0,
          ...emptyQuality(),
          peakOnlineGateways: 0,
          peakAppWebSockets: 0,
        };
        this.pendingBuckets.set(bucketKey, bucket);
      }
      mergeDelta(bucket, normalizedDelta);
      mergeQuality(bucket, normalizedQuality);
      bucket.peakOnlineGateways = Math.max(
        bucket.peakOnlineGateways,
        safeConcurrency(concurrency.onlineGateways),
      );
      bucket.peakAppWebSockets = Math.max(
        bucket.peakAppWebSockets,
        safeConcurrency(concurrency.appWebSockets),
      );
    }
  }

  private mergeFailedBatch(
    buckets: Map<string, MetricBucket>,
    activities: Map<string, {
      gatewayId: string;
      granularity: MetricGranularity;
      bucketStart: string;
    }>,
    gatewayUpdates: Map<string, GatewayUpdate>,
  ): void {
    for (const [key, source] of buckets) {
      const target = this.pendingBuckets.get(key);
      if (target) {
        mergeDelta(target, source);
        mergeQuality(target, source);
        target.peakOnlineGateways = Math.max(
          target.peakOnlineGateways,
          source.peakOnlineGateways,
        );
        target.peakAppWebSockets = Math.max(
          target.peakAppWebSockets,
          source.peakAppWebSockets,
        );
      } else if (this.pendingBuckets.size < this.maxPendingBuckets) {
        this.pendingBuckets.set(key, source);
      } else {
        this.droppedEvents += 1;
      }
    }
    for (const [key, activity] of activities) {
      if (
        !this.pendingActivities.has(key)
        && this.pendingActivities.size < this.maxPendingActivities
      ) {
        this.pendingActivities.set(key, activity);
      }
    }
    for (const [gatewayId, update] of gatewayUpdates) {
      const current = this.pendingGatewayUpdates.get(gatewayId);
      if (!current || current.lastConnectedAt < update.lastConnectedAt) {
        if (current || this.pendingGatewayUpdates.size < this.maxPendingGatewayUpdates) {
          this.pendingGatewayUpdates.set(gatewayId, update);
        }
      }
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer) {
      return;
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flush().catch((error) => {
        console.error(
          "[relay] PostgreSQL 趋势统计写入失败:",
          error instanceof Error ? error.message : String(error),
        );
      });
    }, this.flushIntervalMs);
    this.flushTimer.unref?.();
  }
}

async function writeGatewayUpdate(
  transaction: RelaySqlTransaction,
  update: GatewayUpdate,
): Promise<void> {
  await transaction.query(
    `UPDATE relay_gateways
     SET last_connected_at = GREATEST(
           COALESCE(last_connected_at, $2::timestamptz),
           $2::timestamptz
         ),
         last_active_at = GREATEST(
           COALESCE(last_active_at, $3::timestamptz),
           $3::timestamptz
         ),
         gateway_version = $4
     WHERE id = $1`,
    [
      update.gatewayId,
      update.lastConnectedAt,
      update.lastActiveAt,
      update.gatewayVersion,
    ],
  );
}

async function writeMetricBucket(
  transaction: RelaySqlTransaction,
  bucket: MetricBucket,
): Promise<void> {
  const qualityColumns = QUALITY_KEYS.map((key) => QUALITY_COLUMNS[key]);
  const columns = [
    "granularity",
    "bucket_start",
    "request_count",
    "websocket_count",
    "bytes_from_app",
    "bytes_to_app",
    "error_count",
    "peak_online_gateways",
    "peak_app_websockets",
    ...qualityColumns,
  ];
  const additive = [
    "request_count",
    "websocket_count",
    "bytes_from_app",
    "bytes_to_app",
    "error_count",
    ...qualityColumns,
  ];
  const placeholders = columns.map((_, index) => `$${index + 1}`).join(", ");
  // 列名全部来自本文件常量，不含外部输入，可以安全拼接。
  await transaction.query(
    `INSERT INTO relay_metric_buckets (${columns.join(", ")})
     VALUES (${placeholders})
     ON CONFLICT (granularity, bucket_start) DO UPDATE SET
       ${additive.map((column) => `${column} = relay_metric_buckets.${column} + EXCLUDED.${column}`).join(",\n       ")},
       peak_online_gateways = GREATEST(
         relay_metric_buckets.peak_online_gateways,
         EXCLUDED.peak_online_gateways
       ),
       peak_app_websockets = GREATEST(
         relay_metric_buckets.peak_app_websockets,
         EXCLUDED.peak_app_websockets
       )`,
    [
      bucket.granularity,
      bucket.bucketStart,
      bucket.requestCount,
      bucket.websocketCount,
      bucket.bytesFromApp,
      bucket.bytesToApp,
      bucket.errorCount,
      bucket.peakOnlineGateways,
      bucket.peakAppWebSockets,
      ...QUALITY_KEYS.map((key) => bucket[key]),
    ],
  );
}

async function cleanupExpiredAnalytics(
  transaction: RelaySqlTransaction,
  now: Date,
): Promise<void> {
  // 小时桶保留 30 天用于近期排障，天桶保留 400 天用于同比与长期运营趋势。
  const hourCutoff = new Date(now.getTime() - HOUR_RETENTION_MS).toISOString();
  const dayCutoff = new Date(now.getTime() - DAY_RETENTION_MS).toISOString();
  for (const table of ["relay_metric_buckets", "relay_gateway_activity"] as const) {
    await transaction.query(
      `DELETE FROM ${table}
       WHERE ctid IN (
         SELECT ctid
         FROM ${table}
         WHERE (granularity = 'hour' AND bucket_start < $1::timestamptz)
            OR (granularity = 'day' AND bucket_start < $2::timestamptz)
         LIMIT $3
       )`,
      [hourCutoff, dayCutoff, CLEANUP_BATCH_SIZE],
    );
  }
}

function bucketStartFor(date: Date, granularity: MetricGranularity): string {
  const value = new Date(date);
  value.setUTCMinutes(0, 0, 0);
  if (granularity === "day") {
    value.setUTCHours(0, 0, 0, 0);
  }
  return value.toISOString();
}

function normalizeDelta(delta: GatewayTrafficDelta): Required<GatewayTrafficDelta> {
  return {
    requestCount: safeCounter(delta.requestCount),
    websocketCount: safeCounter(delta.websocketCount),
    bytesFromApp: safeCounter(delta.bytesFromApp),
    bytesToApp: safeCounter(delta.bytesToApp),
    errorCount: safeCounter(delta.errorCount),
  };
}

function safeCounter(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) && value > 0
    ? Math.trunc(value)
    : 0;
}

function safeConcurrency(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

function mergeDelta(
  target: Required<GatewayTrafficDelta>,
  source: Required<GatewayTrafficDelta>,
): void {
  target.requestCount += source.requestCount;
  target.websocketCount += source.websocketCount;
  target.bytesFromApp += source.bytesFromApp;
  target.bytesToApp += source.bytesToApp;
  target.errorCount += source.errorCount;
}

function emptyQuality(): Required<RelayQualityDelta> {
  return Object.fromEntries(QUALITY_KEYS.map((key) => [key, 0])) as Required<RelayQualityDelta>;
}

function normalizeQuality(quality: RelayQualityDelta): Required<RelayQualityDelta> {
  const result = emptyQuality();
  for (const key of QUALITY_KEYS) {
    result[key] = safeCounter(quality[key]);
  }
  return result;
}

function mergeQuality(
  target: Required<RelayQualityDelta>,
  source: Required<RelayQualityDelta>,
): void {
  for (const key of QUALITY_KEYS) {
    target[key] += source[key];
  }
}
