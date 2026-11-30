import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { createRelayDatabase } from "./database.js";
import { runRelayDatabaseMigrations } from "./database-migrations.js";
import { RelayRegistryStore } from "./registry-store.js";

const databaseUrl = process.env.RELAY_TEST_DATABASE_URL?.trim();

test("Relay 使用真实 PostgreSQL 完成迁移、事务和重启恢复", {
  skip: databaseUrl ? false : "未设置 RELAY_TEST_DATABASE_URL",
}, async () => {
  const schema = `relay_test_${randomBytes(8).toString("hex")}`;
  const admin = createRelayDatabase({
    connectionString: databaseUrl!,
    max: 2,
    ssl: false,
  });
  const scopedUrl = new URL(databaseUrl!);
  scopedUrl.searchParams.set("options", `-c search_path=${schema}`);
  let database = createRelayDatabase({
    connectionString: scopedUrl.toString(),
    max: 2,
    ssl: false,
  });

  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
    await database.verifyConnection();
    await runRelayDatabaseMigrations(database);
    await runRelayDatabaseMigrations(database);

    const store = new RelayRegistryStore(database, 100, 10);
    await store.load();
    const enrollment = {
      installationId: `ri-${randomBytes(16).toString("hex")}`,
      installationSecret: randomBytes(32).toString("base64url"),
      gatewayToken: randomBytes(32).toString("base64url"),
      gatewayVersion: "1.4.43",
    };
    const created = await store.enroll(
      enrollment,
      new Date("2026-09-16T08:00:00.000Z"),
    );
    const repeated = await store.enroll(enrollment);
    assert.equal(repeated.created, false);
    assert.equal(repeated.gateway.id, created.gateway.id);
    store.recordTraffic(created.gateway.id, {
      requestCount: 3,
      websocketCount: 2,
      bytesFromApp: 128,
      bytesToApp: 256,
      errorCount: 1,
    }, new Date("2026-09-16T08:30:00.000Z"));
    await store.flush();
    await database.close();

    database = createRelayDatabase({
      connectionString: scopedUrl.toString(),
      max: 2,
      ssl: false,
    });
    const restored = new RelayRegistryStore(database);
    await restored.load();
    const restoredEnrollment = await restored.enroll(enrollment);
    assert.equal(restoredEnrollment.gateway.id, created.gateway.id);
    assert.equal(restored.authenticate(created.gateway.id, enrollment.gatewayToken), true);
    assert.deepEqual(restored.get(created.gateway.id), {
      ...created.gateway,
      lastActiveAt: "2026-09-16T08:30:00.000Z",
      requestCount: 3,
      websocketCount: 2,
      bytesFromApp: 128,
      bytesToApp: 256,
      errorCount: 1,
    });
    await restored.setDisabled(created.gateway.id, true);
    assert.equal(restored.authenticate(created.gateway.id, enrollment.gatewayToken), false);

    const migrationCount = await database.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM relay_schema_migrations",
    );
    assert.equal(migrationCount.rows[0]?.count, "2");
  } finally {
    await database.close().catch(() => undefined);
    await admin.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
      .catch(() => undefined);
    await admin.close().catch(() => undefined);
  }
});
