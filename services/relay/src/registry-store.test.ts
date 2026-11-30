import assert from "node:assert/strict";
import test from "node:test";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import { RelayRegistryStore } from "./registry-store.js";

interface GatewayRow {
  id: string;
  name: string;
  token_hash: string;
  installation_id_hash: string | null;
  installation_secret_hash: string | null;
  created_at: string;
  disabled: boolean;
  last_connected_at: string | null;
  last_active_at: string | null;
  gateway_version: string | null;
  request_count: number;
  websocket_count: number;
  bytes_from_app: number;
  bytes_to_app: number;
  error_count: number;
}

class RegistryDatabase implements RelaySqlClient, RelaySqlTransaction {
  readonly records = new Map<string, GatewayRow>();
  failInsert = false;

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<RelaySqlQueryResult<Row>> {
    if (text.includes("ORDER BY created_at ASC")) {
      return result([...this.records.values()] as unknown as Row[]);
    }
    if (text.includes("WHERE installation_id_hash = $1")) {
      const installationIdHash = String(values[0] ?? "");
      const record = [...this.records.values()].find(
        (item) => item.installation_id_hash === installationIdHash,
      );
      return result((record ? [record] : []) as unknown as Row[]);
    }
    if (text.includes("SELECT COUNT(*) AS count")) {
      return result([{ count: String(this.records.size) }] as unknown as Row[]);
    }
    if (text.includes("INSERT INTO relay_gateways")) {
      if (this.failInsert) throw new Error("database_insert_failed");
      const automatic = text.includes("installation_id_hash");
      const [id, name, tokenHash] = values as string[];
      const installationIdHash = automatic ? String(values[3]) : null;
      const installationSecretHash = automatic ? String(values[4]) : null;
      const createdAt = String(values[automatic ? 5 : 3]);
      const gatewayVersion = automatic ? String(values[6]) : null;
      this.records.set(id!, {
        id: id!,
        name: name!,
        token_hash: tokenHash!,
        installation_id_hash: installationIdHash,
        installation_secret_hash: installationSecretHash,
        created_at: createdAt!,
        disabled: false,
        last_connected_at: null,
        last_active_at: null,
        gateway_version: gatewayVersion,
        request_count: 0,
        websocket_count: 0,
        bytes_from_app: 0,
        bytes_to_app: 0,
        error_count: 0,
      });
      return result([], 1);
    }
    if (text.includes("SET disabled = $2")) {
      const [id, disabled] = values as [string, boolean];
      const record = this.records.get(id);
      if (!record) return result([], 0);
      record.disabled = disabled;
      return result([{ id }] as unknown as Row[], 1);
    }
    if (text.includes("SET request_count = request_count + $2")) {
      const [id, requests, websockets, fromApp, toApp, errors, lastActiveAt] = values as [
        string, number, number, number, number, number, string,
      ];
      const record = this.records.get(id);
      if (!record) return result([], 0);
      record.request_count += requests;
      record.websocket_count += websockets;
      record.bytes_from_app += fromApp;
      record.bytes_to_app += toApp;
      record.error_count += errors;
      record.last_active_at = lastActiveAt;
      return result([], 1);
    }
    return result([]);
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

test("Relay PostgreSQL 注册表只保存 Token 哈希并可重新认证", async () => {
  const database = new RegistryDatabase();
  const store = new RelayRegistryStore(database, 2, 10);
  const created = await store.create("家庭 Gateway");
  assert.equal(store.authenticate(created.gateway.id, created.token), true);
  assert.equal(store.authenticate(created.gateway.id, "wrong-token-value"), false);

  const persisted = database.records.get(created.gateway.id);
  assert.ok(persisted);
  assert.equal(JSON.stringify(persisted).includes(created.token), false);
  assert.match(persisted.token_hash, /^[a-f0-9]{64}$/);

  const restored = new RelayRegistryStore(database, 2, 10);
  await restored.load();
  assert.equal(restored.authenticate(created.gateway.id, created.token), true);
  restored.recordConnected(
    created.gateway.id,
    "1.4.43",
    new Date("2026-09-16T08:00:00.000Z"),
  );
  assert.equal(restored.get(created.gateway.id)?.gatewayVersion, "1.4.43");
  assert.equal(
    restored.get(created.gateway.id)?.lastConnectedAt,
    "2026-09-16T08:00:00.000Z",
  );
});

test("Relay 自动注册首次创建并对重复申请保持幂等", async () => {
  const database = new RegistryDatabase();
  const store = new RelayRegistryStore(database, 2, 10);
  const input = {
    installationId: `ri-${"a".repeat(32)}`,
    installationSecret: "s".repeat(43),
    gatewayToken: "t".repeat(43),
    gatewayVersion: "1.4.43",
  };

  const first = await store.enroll(input, new Date("2026-09-16T10:00:00.000Z"));
  const repeated = await store.enroll(input, new Date("2026-09-16T10:01:00.000Z"));

  assert.equal(first.created, true);
  assert.equal(repeated.created, false);
  assert.equal(repeated.gateway.id, first.gateway.id);
  assert.equal(store.authenticate(first.gateway.id, input.gatewayToken), true);
  const persisted = database.records.get(first.gateway.id);
  assert.ok(persisted);
  assert.match(persisted.installation_id_hash ?? "", /^[a-f0-9]{64}$/);
  assert.match(persisted.installation_secret_hash ?? "", /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(persisted).includes(input.installationId), false);
  assert.equal(JSON.stringify(persisted).includes(input.installationSecret), false);
  assert.equal(JSON.stringify(persisted).includes(input.gatewayToken), false);
  assert.equal(JSON.stringify(first.gateway).includes("installation"), false);
});

test("Relay 自动注册拒绝身份冲突、禁用绕过和超出容量", async () => {
  const database = new RegistryDatabase();
  const store = new RelayRegistryStore(database, 1, 10);
  const input = {
    installationId: `ri-${"b".repeat(32)}`,
    installationSecret: "x".repeat(43),
    gatewayToken: "y".repeat(43),
    gatewayVersion: "1.4.43",
  };
  const enrolled = await store.enroll(input);

  await assert.rejects(
    store.enroll({ ...input, installationSecret: "z".repeat(43) }),
    /identity_conflict/,
  );
  await assert.rejects(
    store.enroll({ ...input, gatewayToken: "q".repeat(43) }),
    /identity_conflict/,
  );
  await store.setDisabled(enrolled.gateway.id, true);
  await assert.rejects(store.enroll(input), /gateway_disabled/);
  await assert.rejects(store.enroll({
    ...input,
    installationId: `ri-${"c".repeat(32)}`,
    installationSecret: "m".repeat(43),
    gatewayToken: "n".repeat(43),
  }), /capacity/);
});

test("Relay PostgreSQL 注册表执行容量、禁用和批量统计边界", async () => {
  const database = new RegistryDatabase();
  const store = new RelayRegistryStore(database, 1, 10);
  const created = await store.create("内测 Gateway");
  store.recordTraffic(created.gateway.id, {
    requestCount: 2,
    websocketCount: 1,
    bytesFromApp: 100,
    bytesToApp: 200,
    errorCount: 1,
  }, new Date("2026-09-16T08:00:00.000Z"));
  assert.deepEqual(store.get(created.gateway.id), {
    ...created.gateway,
    lastActiveAt: "2026-09-16T08:00:00.000Z",
    requestCount: 2,
    websocketCount: 1,
    bytesFromApp: 100,
    bytesToApp: 200,
    errorCount: 1,
  });
  await store.flush();
  assert.equal(database.records.get(created.gateway.id)?.request_count, 2);
  await store.setDisabled(created.gateway.id, true);
  assert.equal(store.authenticate(created.gateway.id, created.token), false);
  await assert.rejects(store.create("第二台"), /capacity/);
});

test("Relay PostgreSQL 事务失败时不更新注册缓存", async () => {
  const database = new RegistryDatabase();
  database.failInsert = true;
  const store = new RelayRegistryStore(database);

  await assert.rejects(store.create("失败 Gateway"), /database_insert_failed/);
  assert.deepEqual(store.list(), []);
});

function result<Row extends Record<string, unknown>>(
  rows: Row[],
  rowCount = rows.length,
): RelaySqlQueryResult<Row> {
  return { rows, rowCount };
}
