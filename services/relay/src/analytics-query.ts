import { QUALITY_COLUMNS, type RelayQualityDelta } from "./analytics-store.js";
import type { RelaySqlClient } from "./database.js";

export type RelayAnalyticsRange = "24h" | "7d" | "30d";

interface AnalyticsRangeSpec {
  range: RelayAnalyticsRange;
  granularity: "hour" | "day";
  pointCount: number;
  stepMs: number;
}

interface GatewaySummaryRow {
  registered_gateways: string | number;
  enabled_gateways: string | number;
  new_gateways: string | number;
}

interface ActivitySummaryRow {
  active_today: string | number;
  active_7d: string | number;
  active_30d: string | number;
}

interface MetricRow {
  bucket_start: string | Date;
  request_count: string | number;
  websocket_count: string | number;
  bytes_from_app: string | number;
  bytes_to_app: string | number;
  error_count: string | number;
  peak_online_gateways: string | number;
  peak_app_websockets: string | number;
}

interface ActivityPointRow {
  bucket_start: string | Date;
  active_gateways: string | number;
}

interface NewGatewayPointRow {
  bucket_start: string | Date;
  new_gateways: string | number;
}

export interface RelayAnalyticsCurrentSnapshot {
  onlineGateways: number;
  appWebSockets: number;
  inFlightRequests: number;
}

export interface RelayAnalyticsPoint extends Required<RelayQualityDelta> {
  bucketStart: string;
  activeGateways: number;
  newGateways: number;
  requestCount: number;
  websocketCount: number;
  bytesFromApp: number;
  bytesToApp: number;
  errorCount: number;
  peakOnlineGateways: number;
  peakAppWebSockets: number;
}

export interface RelayAnalyticsResponse {
  range: RelayAnalyticsRange;
  generatedAt: string;
  summary: {
    registeredGateways: number;
    enabledGateways: number;
    disabledGateways: number;
    onlineGateways: number;
    appWebSockets: number;
    inFlightRequests: number;
    activeToday: number;
    active7d: number;
    active30d: number;
    newGateways: number;
  };
  points: RelayAnalyticsPoint[];
}

const RANGE_SPECS: Record<RelayAnalyticsRange, AnalyticsRangeSpec> = {
  "24h": {
    range: "24h",
    granularity: "hour",
    pointCount: 24,
    stepMs: 60 * 60 * 1_000,
  },
  "7d": {
    range: "7d",
    granularity: "day",
    pointCount: 7,
    stepMs: 24 * 60 * 60 * 1_000,
  },
  "30d": {
    range: "30d",
    granularity: "day",
    pointCount: 30,
    stepMs: 24 * 60 * 60 * 1_000,
  },
};

export function parseAnalyticsRange(value: string | null): AnalyticsRangeSpec | undefined {
  if (value === "24h" || value === "7d" || value === "30d") {
    return RANGE_SPECS[value];
  }
  return undefined;
}

export class RelayAnalyticsQuery {
  constructor(private readonly database: RelaySqlClient) {}

  async get(
    range: RelayAnalyticsRange,
    current: RelayAnalyticsCurrentSnapshot,
    now = new Date(),
  ): Promise<RelayAnalyticsResponse> {
    const spec = RANGE_SPECS[range];
    const currentBucket = truncateToBucket(now, spec.granularity);
    const rangeStart = new Date(
      currentBucket.getTime() - (spec.pointCount - 1) * spec.stepMs,
    );
    const todayStart = truncateToBucket(now, "day");
    const sevenDayStart = new Date(todayStart.getTime() - 6 * RANGE_SPECS["7d"].stepMs);
    const thirtyDayStart = new Date(todayStart.getTime() - 29 * RANGE_SPECS["30d"].stepMs);

    const [gatewaySummary, activitySummary, metrics, activity, newGateways] = await Promise.all([
      this.database.query<GatewaySummaryRow>(
        `SELECT
           COUNT(*) AS registered_gateways,
           COUNT(*) FILTER (WHERE disabled = FALSE) AS enabled_gateways,
           COUNT(*) FILTER (WHERE created_at >= $1::timestamptz) AS new_gateways
         FROM relay_gateways`,
        [rangeStart.toISOString()],
      ),
      this.database.query<ActivitySummaryRow>(
        `SELECT
           COUNT(DISTINCT gateway_id) FILTER (
             WHERE granularity = 'day' AND bucket_start >= $1::timestamptz
           ) AS active_today,
           COUNT(DISTINCT gateway_id) FILTER (
             WHERE granularity = 'day' AND bucket_start >= $2::timestamptz
           ) AS active_7d,
           COUNT(DISTINCT gateway_id) FILTER (
             WHERE granularity = 'day' AND bucket_start >= $3::timestamptz
           ) AS active_30d
         FROM relay_gateway_activity
         WHERE granularity = 'day' AND bucket_start >= $3::timestamptz`,
        [
          todayStart.toISOString(),
          sevenDayStart.toISOString(),
          thirtyDayStart.toISOString(),
        ],
      ),
      this.database.query<MetricRow>(
        `SELECT
           bucket_start,
           request_count,
           websocket_count,
           bytes_from_app,
           bytes_to_app,
           error_count,
           peak_online_gateways,
           peak_app_websockets,
           ${Object.values(QUALITY_COLUMNS).join(",\n           ")}
         FROM relay_metric_buckets
         WHERE granularity = $1 AND bucket_start >= $2::timestamptz
         ORDER BY bucket_start ASC
         LIMIT $3`,
        [spec.granularity, rangeStart.toISOString(), spec.pointCount],
      ),
      this.database.query<ActivityPointRow>(
        `SELECT bucket_start, COUNT(*) AS active_gateways
         FROM relay_gateway_activity
         WHERE granularity = $1 AND bucket_start >= $2::timestamptz
         GROUP BY bucket_start
         ORDER BY bucket_start ASC
         LIMIT $3`,
        [spec.granularity, rangeStart.toISOString(), spec.pointCount],
      ),
      this.database.query<NewGatewayPointRow>(
        `SELECT
           date_trunc('${spec.granularity}', created_at AT TIME ZONE 'UTC')
             AT TIME ZONE 'UTC' AS bucket_start,
           COUNT(*) AS new_gateways
         FROM relay_gateways
         WHERE created_at >= $1::timestamptz
         GROUP BY bucket_start
         ORDER BY bucket_start ASC
         LIMIT $2`,
        [rangeStart.toISOString(), spec.pointCount],
      ),
    ]);

    const points = buildEmptyPoints(spec, rangeStart);
    const pointMap = new Map(points.map((point) => [point.bucketStart, point]));
    for (const row of metrics.rows) {
      const point = pointMap.get(timestampString(row.bucket_start));
      if (!point) continue;
      point.requestCount = safeCounter(row.request_count);
      point.websocketCount = safeCounter(row.websocket_count);
      point.bytesFromApp = safeCounter(row.bytes_from_app);
      point.bytesToApp = safeCounter(row.bytes_to_app);
      point.errorCount = safeCounter(row.error_count);
      point.peakOnlineGateways = safeCounter(row.peak_online_gateways);
      point.peakAppWebSockets = safeCounter(row.peak_app_websockets);
      for (const [key, column] of Object.entries(QUALITY_COLUMNS)) {
        point[key as keyof RelayQualityDelta] = safeCounter(
          (row as unknown as Record<string, string | number>)[column] ?? 0,
        );
      }
    }
    for (const row of activity.rows) {
      const point = pointMap.get(timestampString(row.bucket_start));
      if (point) point.activeGateways = safeCounter(row.active_gateways);
    }
    for (const row of newGateways.rows) {
      const point = pointMap.get(timestampString(row.bucket_start));
      if (point) point.newGateways = safeCounter(row.new_gateways);
    }

    const gatewayCounts = gatewaySummary.rows[0];
    const activityCounts = activitySummary.rows[0];
    const registeredGateways = safeCounter(gatewayCounts?.registered_gateways ?? 0);
    const enabledGateways = safeCounter(gatewayCounts?.enabled_gateways ?? 0);
    return {
      range,
      generatedAt: now.toISOString(),
      summary: {
        registeredGateways,
        enabledGateways,
        disabledGateways: Math.max(0, registeredGateways - enabledGateways),
        onlineGateways: safeCounter(current.onlineGateways),
        appWebSockets: safeCounter(current.appWebSockets),
        inFlightRequests: safeCounter(current.inFlightRequests),
        activeToday: safeCounter(activityCounts?.active_today ?? 0),
        active7d: safeCounter(activityCounts?.active_7d ?? 0),
        active30d: safeCounter(activityCounts?.active_30d ?? 0),
        newGateways: safeCounter(gatewayCounts?.new_gateways ?? 0),
      },
      points,
    };
  }
}

function buildEmptyPoints(
  spec: AnalyticsRangeSpec,
  start: Date,
): RelayAnalyticsPoint[] {
  return Array.from({ length: spec.pointCount }, (_, index) => ({
    bucketStart: new Date(start.getTime() + index * spec.stepMs).toISOString(),
    activeGateways: 0,
    newGateways: 0,
    requestCount: 0,
    websocketCount: 0,
    bytesFromApp: 0,
    bytesToApp: 0,
    errorCount: 0,
    peakOnlineGateways: 0,
    peakAppWebSockets: 0,
    ...(Object.fromEntries(
      Object.keys(QUALITY_COLUMNS).map((key) => [key, 0]),
    ) as Required<RelayQualityDelta>),
  }));
}

function truncateToBucket(date: Date, granularity: "hour" | "day"): Date {
  const value = new Date(date);
  value.setUTCMinutes(0, 0, 0);
  if (granularity === "day") {
    value.setUTCHours(0, 0, 0, 0);
  }
  return value;
}

function timestampString(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function safeCounter(value: string | number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
