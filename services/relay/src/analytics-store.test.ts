import assert from "node:assert/strict";
import test from "node:test";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import {
  httpQualityDelta,
  QUALITY_COLUMNS,
  RelayAnalyticsStore,
} from "./analytics-store.js";

interface CapturedQuery {
  text: string;
  values: readonly unknown[];
}

class AnalyticsDatabase implements RelaySqlClient, RelaySqlTransaction {
  readonly queries: CapturedQuery[] = [];
  failTransactions = false;

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<RelaySqlQueryResult<Row>> {
    this.queries.push({ text, values });
    return { rows: [], rowCount: 1 };
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    if (this.failTransactions) {
      throw new Error("analytics_database_unavailable");
    }
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

test("Relay 统计按小时和日期聚合用户、请求、流量与并发峰值", async () => {
  const database = new AnalyticsDatabase();
  const analytics = new RelayAnalyticsStore(database, {
    flushIntervalMs: 10,
    cleanupIntervalMs: 6 * 60 * 60 * 1_000,
  });
  const now = new Date("2026-09-16T08:35:40.000Z");

  analytics.recordGatewayConnected("gw-1234567890abcdef", "1.4.43", 3, now);
  analytics.recordTraffic("gw-1234567890abcdef", {
    requestCount: 1,
    bytesFromApp: 128,
  }, { onlineGateways: 3, appWebSockets: 0 }, now);
  analytics.recordAppWebSocketOpened("gw-1234567890abcdef", 3, 4, now);
  analytics.recordTraffic("gw-1234567890abcdef", {
    bytesToApp: 256,
    errorCount: 1,
  }, { onlineGateways: 3, appWebSockets: 4 }, now);
  await analytics.flush(now);

  const gatewayUpdate = database.queries.find((query) =>
    query.text.includes("SET last_connected_at"));
  assert.deepEqual(gatewayUpdate?.values, [
    "gw-1234567890abcdef",
    "2026-09-16T08:35:40.000Z",
    "2026-09-16T08:35:40.000Z",
    "1.4.43",
  ]);

  const metricUpserts = database.queries.filter((query) =>
    query.text.includes("INSERT INTO relay_metric_buckets"));
  assert.equal(metricUpserts.length, 2);
  assert.deepEqual(metricUpserts.map((query) => query.values.slice(0, 9)), [
    ["hour", "2026-09-16T08:00:00.000Z", 1, 1, 128, 256, 1, 3, 4],
    ["day", "2026-09-16T00:00:00.000Z", 1, 1, 128, 256, 1, 3, 4],
  ]);

  const activityUpserts = database.queries.filter((query) =>
    query.text.includes("INSERT INTO relay_gateway_activity"));
  assert.equal(activityUpserts.length, 2);
  assert.deepEqual(activityUpserts.map((query) => query.values), [
    ["gw-1234567890abcdef", "hour", "2026-09-16T08:00:00.000Z"],
    ["gw-1234567890abcdef", "day", "2026-09-16T00:00:00.000Z"],
  ]);
  assert.equal(analytics.health.ok, true);
});

test("Relay 统计写入失败时保留有界待写数据并标记降级", async () => {
  const database = new AnalyticsDatabase();
  const analytics = new RelayAnalyticsStore(database, {
    flushIntervalMs: 10,
    maxPendingBuckets: 2,
    maxPendingActivities: 2,
  });
  database.failTransactions = true;

  analytics.recordTraffic("gw-1234567890abcdef", { requestCount: 1 }, {
    onlineGateways: 1,
    appWebSockets: 0,
  }, new Date("2026-09-16T08:00:00.000Z"));
  await assert.rejects(
    analytics.flush(new Date("2026-09-16T08:01:00.000Z")),
    /analytics_database_unavailable/,
  );

  assert.equal(analytics.health.ok, false);
  assert.equal(analytics.health.pendingBuckets, 2);
  assert.equal(analytics.health.pendingActivities, 2);

  analytics.recordTraffic("gw-fedcba0987654321", { requestCount: 1 }, {
    onlineGateways: 2,
    appWebSockets: 0,
  }, new Date("2026-09-16T09:00:00.000Z"));
  assert.ok(analytics.health.droppedEvents > 0);
});

test("Relay 质量指标按状态码、耗时分档和 WebSocket 时长合并", async () => {
  const database = new AnalyticsDatabase();
  const analytics = new RelayAnalyticsStore(database, { flushIntervalMs: 10 });
  const now = new Date("2026-09-16T08:35:40.000Z");
  const concurrency = { onlineGateways: 1, appWebSockets: 0 };

  analytics.recordTraffic("gw-1234567890abcdef", {}, concurrency, now, httpQualityDelta(200, 40));
  analytics.recordTraffic("gw-1234567890abcdef", {}, concurrency, now, httpQualityDelta(404, 400));
  analytics.recordTraffic("gw-1234567890abcdef", {}, concurrency, now, httpQualityDelta(502, 6_000));
  analytics.recordQuality({ timeoutCount: 1, offlineCount: 2 }, concurrency, now);
  analytics.recordQuality({ wsClosedCount: 1, wsDurationSumS: 90 }, concurrency, now);
  await analytics.flush(now);

  const hour = database.queries.find((query) =>
    query.text.includes("INSERT INTO relay_metric_buckets") && query.values[0] === "hour");
  assert.ok(hour);
  const columns = Object.values(QUALITY_COLUMNS);
  const quality = Object.fromEntries(
    columns.map((column, index) => [column, hour.values[9 + index]]),
  );
  assert.deepEqual(quality, {
    status_2xx: 1,
    status_3xx: 0,
    status_4xx: 1,
    status_5xx: 1,
    timeout_count: 1,
    offline_count: 2,
    latency_sum_ms: 6_440,
    latency_lt_100ms: 1,
    latency_lt_1s: 1,
    latency_lt_5s: 0,
    latency_ge_5s: 1,
    ws_closed_count: 1,
    ws_duration_sum_s: 90,
    gateway_connects: 0,
  });
  assert.match(hour.text, /status_5xx = relay_metric_buckets\.status_5xx \+ EXCLUDED\.status_5xx/);
});
