import assert from "node:assert/strict";
import test from "node:test";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import {
  RelayAnalyticsQuery,
  parseAnalyticsRange,
} from "./analytics-query.js";

class QueryDatabase implements RelaySqlClient, RelaySqlTransaction {
  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
  ): Promise<RelaySqlQueryResult<Row>> {
    if (text.includes("COUNT(*) AS registered_gateways")) {
      return result([{
        registered_gateways: "5",
        enabled_gateways: "4",
        new_gateways: "2",
      }] as unknown as Row[]);
    }
    if (text.includes("active_today")) {
      return result([{
        active_today: "3",
        active_7d: "4",
        active_30d: "5",
      }] as unknown as Row[]);
    }
    if (text.includes("FROM relay_metric_buckets")) {
      return result([{
        bucket_start: "2026-09-16T08:00:00.000Z",
        request_count: "10",
        websocket_count: "2",
        bytes_from_app: "100",
        bytes_to_app: "200",
        error_count: "1",
        peak_online_gateways: 3,
        peak_app_websockets: 4,
      }] as unknown as Row[]);
    }
    if (text.includes("FROM relay_gateway_activity")) {
      return result([{
        bucket_start: "2026-09-16T08:00:00.000Z",
        active_gateways: "3",
      }] as unknown as Row[]);
    }
    if (text.includes("FROM relay_gateways") && text.includes("new_gateways")) {
      return result([{
        bucket_start: "2026-09-16T08:00:00.000Z",
        new_gateways: "2",
      }] as unknown as Row[]);
    }
    return result([]);
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

test("Relay 趋势查询只接受固定范围并返回固定点数", async () => {
  assert.equal(parseAnalyticsRange("24h")?.pointCount, 24);
  assert.equal(parseAnalyticsRange("7d")?.pointCount, 7);
  assert.equal(parseAnalyticsRange("30d")?.pointCount, 30);
  assert.equal(parseAnalyticsRange("90d"), undefined);

  const analytics = new RelayAnalyticsQuery(new QueryDatabase());
  const response = await analytics.get("24h", {
    onlineGateways: 3,
    appWebSockets: 4,
    inFlightRequests: 2,
  }, new Date("2026-09-16T08:45:00.000Z"));

  assert.equal(response.points.length, 24);
  assert.equal(response.points[0]?.bucketStart, "2026-09-15T09:00:00.000Z");
  const { bucketStart, activeGateways, newGateways, requestCount, websocketCount,
    bytesFromApp, bytesToApp, errorCount, peakOnlineGateways, peakAppWebSockets,
    status5xx } = response.points.at(-1)!;
  assert.equal(status5xx, 0);
  assert.deepEqual({
    bucketStart, activeGateways, newGateways, requestCount, websocketCount,
    bytesFromApp, bytesToApp, errorCount, peakOnlineGateways, peakAppWebSockets,
  }, {
    bucketStart: "2026-09-16T08:00:00.000Z",
    activeGateways: 3,
    newGateways: 2,
    requestCount: 10,
    websocketCount: 2,
    bytesFromApp: 100,
    bytesToApp: 200,
    errorCount: 1,
    peakOnlineGateways: 3,
    peakAppWebSockets: 4,
  });
  assert.deepEqual(response.summary, {
    registeredGateways: 5,
    enabledGateways: 4,
    disabledGateways: 1,
    onlineGateways: 3,
    appWebSockets: 4,
    inFlightRequests: 2,
    activeToday: 3,
    active7d: 4,
    active30d: 5,
    newGateways: 2,
  });
});

function result<Row extends Record<string, unknown>>(
  rows: Row[],
): RelaySqlQueryResult<Row> {
  return { rows, rowCount: rows.length };
}
