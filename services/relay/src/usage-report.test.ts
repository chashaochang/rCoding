import assert from "node:assert/strict";
import test from "node:test";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";
import { displayDeviceModel } from "./usage-query.js";
import { hashIdentifier, parseUsageReport, UsageReportError } from "./usage-report.js";
import { createUsageRoute } from "./usage-route.js";
import { RelayUsageStore } from "./usage-store.js";

const NOW = new Date("2026-11-06T08:00:00.000Z");
const INSTALLATION_ID = `ri-${"a".repeat(32)}`;
const SECRET = "s".repeat(43);

function validReport(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    installationId: INSTALLATION_ID,
    installationSecret: SECRET,
    gateway: {
      version: "1.6.0",
      platform: "darwin",
      osVersion: "macOS 15.5",
      arch: "arm64",
      cpuModel: "Apple M3",
      memoryTier: "16G",
      nodeMajor: "22",
      runtimeEnv: "native",
      relayEnabled: true,
      used: true,
      hostname: "should-be-dropped",
    },
    apps: [
      {
        installId: `ai-${"b".repeat(32)}`,
        version: "1.6.0",
        build: "160",
        platform: "ios",
        osVersion: "26.1",
        brand: "Apple",
        model: "iPhone16,1",
        lastSeenDay: "2026-11-05",
      },
    ],
    ...overrides,
  };
}

test("使用上报只保留白名单字段并对 App ID 做 hash", () => {
  const report = parseUsageReport(validReport(), NOW);
  assert.equal(report.gateway.cpuModel, "Apple M3");
  assert.equal("hostname" in report.gateway, false);
  assert.equal(report.apps.length, 1);
  assert.equal(report.apps[0]?.idHash, hashIdentifier(`ai-${"b".repeat(32)}`));
  assert.equal(JSON.stringify(report.apps).includes("ai-"), false);
});

test("使用上报拒绝非法身份并忽略越界的 App 条目", () => {
  assert.throws(
    () => parseUsageReport(validReport({ installationId: "gw-1" }), NOW),
    (error: unknown) => error instanceof UsageReportError,
  );
  const report = parseUsageReport(validReport({
    apps: [
      { installId: "bad", version: "1", platform: "ios", lastSeenDay: "2026-11-05" },
      { installId: `ai-${"c".repeat(32)}`, version: "1", platform: "ios", lastSeenDay: "2026-12-01" },
      { installId: `ai-${"d".repeat(32)}`, version: "1", platform: "web", lastSeenDay: "2026-11-05" },
      { installId: `ai-${"e".repeat(32)}`, version: "1", platform: "android", lastSeenDay: "2026-09-01" },
    ],
  }), NOW);
  assert.equal(report.apps.length, 0);
  assert.equal(
    parseUsageReport(validReport({ gateway: { version: "1.0", runtimeEnv: "k8s" } }), NOW)
      .gateway.runtimeEnv,
    "native",
  );
});

test("使用上报保留 OpenHarmony 平台", () => {
  const report = parseUsageReport(validReport({
    gateway: { ...validReport().gateway, platform: "openharmony", osVersion: "OpenHarmony" },
  }), NOW);
  assert.equal(report.gateway.platform, "openharmony");
  assert.equal(report.gateway.osVersion, "OpenHarmony");
});

class UsageDatabase implements RelaySqlClient, RelaySqlTransaction {
  readonly queries: Array<{ text: string; values: readonly unknown[] }> = [];
  storedSecret: string | null = null;

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<RelaySqlQueryResult<Row>> {
    this.queries.push({ text, values });
    if (text.includes("SELECT secret_hash")) {
      const rows = this.storedSecret === null ? [] : [{ secret_hash: this.storedSecret }];
      return { rows: rows as unknown as Row[], rowCount: rows.length };
    }
    return { rows: [], rowCount: 1 };
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

test("使用统计首次绑定 secret，之后 secret 不匹配拒绝写入", async () => {
  const database = new UsageDatabase();
  const store = new RelayUsageStore(database);
  await store.record(parseUsageReport(validReport(), NOW), NOW);

  const gatewayInsert = database.queries.find((query) =>
    query.text.includes("VALUES ('gateway'"));
  assert.equal(gatewayInsert?.values[0], hashIdentifier(INSTALLATION_ID));
  assert.equal(gatewayInsert?.values[1], hashIdentifier(SECRET));
  const days = database.queries.filter((query) =>
    query.text.includes("INSERT INTO relay_installation_days"));
  assert.deepEqual(days.map((query) => query.values.slice(0, 3)), [
    ["gateway", hashIdentifier(INSTALLATION_ID), "2026-11-06"],
    ["app", hashIdentifier(`ai-${"b".repeat(32)}`), "2026-11-05"],
  ]);
  // 任何写入参数里都不应出现原始安装 ID 或 secret。
  const serialized = JSON.stringify(database.queries.map((query) => query.values));
  assert.equal(serialized.includes(INSTALLATION_ID), false);
  assert.equal(serialized.includes(SECRET), false);

  database.storedSecret = hashIdentifier("other-secret");
  await assert.rejects(
    store.record(parseUsageReport(validReport(), NOW), NOW),
    /usage_report_identity_conflict/,
  );
});

test("使用上报路由校验类型、限流并返回 202", async () => {
  const recorded: unknown[] = [];
  const route = createUsageRoute({
    store: { record: async (report) => { recorded.push(report); } },
    limiters: {
      source: new RelayEnrollmentRateLimiter(100, 100),
      installation: new RelayEnrollmentRateLimiter(1, 100),
    },
  });
  const first = await invoke(route, JSON.stringify(validReport()));
  assert.equal(first.statusCode, 202);
  const second = await invoke(route, JSON.stringify(validReport()));
  assert.equal(second.statusCode, 429);
  const wrongType = await invoke(route, "{}", "text/plain");
  assert.equal(wrongType.statusCode, 415);
  const invalid = await invoke(route, JSON.stringify({ version: 2 }));
  assert.equal(invalid.statusCode, 400);
  assert.equal(recorded.length, 1);
});

test("iOS 机型代号在后台换成名称", () => {
  assert.equal(displayDeviceModel("iPhone16,1"), "iPhone 15 Pro");
  assert.equal(displayDeviceModel("23127PN0CC"), "23127PN0CC");
});

async function invoke(
  route: ReturnType<typeof createUsageRoute>,
  body: string,
  contentType = "application/json",
): Promise<{ statusCode: number; body: string }> {
  const { Readable } = await import("node:stream");
  const request = Object.assign(Readable.from([Buffer.from(body)]), {
    url: "/relay/reports",
    method: "POST",
    headers: { "content-type": contentType, "content-length": String(Buffer.byteLength(body)) },
    socket: { remoteAddress: "203.0.113.5" },
  });
  let statusCode = 0;
  let payload = "";
  const response = {
    set statusCode(value: number) { statusCode = value; },
    get statusCode() { return statusCode; },
    setHeader() {},
    end(chunk: Buffer) { payload = chunk.toString(); },
  };
  assert.equal(await route(request as never, response as never), true);
  return { statusCode, body: payload };
}
