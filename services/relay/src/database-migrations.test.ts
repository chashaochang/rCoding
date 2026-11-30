import assert from "node:assert/strict";
import test from "node:test";
import type {
  RelaySqlClient,
  RelaySqlQueryResult,
  RelaySqlTransaction,
} from "./database.js";
import { runRelayDatabaseMigrations } from "./database-migrations.js";

class MigrationDatabase implements RelaySqlClient, RelaySqlTransaction {
  readonly queries: string[] = [];
  readonly appliedVersions = new Set<number>();

  async query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values: readonly unknown[] = [],
  ): Promise<RelaySqlQueryResult<Row>> {
    this.queries.push(text);
    if (text.includes("SELECT version FROM relay_schema_migrations")) {
      return {
        rows: [...this.appliedVersions]
          .sort((left, right) => left - right)
          .map((version) => ({ version })) as unknown as Row[],
        rowCount: this.appliedVersions.size,
      };
    }
    if (text.includes("INSERT INTO relay_schema_migrations")) {
      this.appliedVersions.add(Number(values[0]));
    }
    return { rows: [], rowCount: 0 };
  }

  async transaction<T>(run: (transaction: RelaySqlTransaction) => Promise<T>): Promise<T> {
    return run(this);
  }

  async verifyConnection(): Promise<void> {}
  async close(): Promise<void> {}
}

test("Relay PostgreSQL 迁移创建用户和趋势表且可重复执行", async () => {
  const database = new MigrationDatabase();

  await runRelayDatabaseMigrations(database);
  const firstRun = database.queries.join("\n");
  assert.match(firstRun, /pg_advisory_xact_lock/);
  assert.match(firstRun, /CREATE TABLE IF NOT EXISTS relay_gateways/);
  assert.match(firstRun, /CREATE TABLE IF NOT EXISTS relay_metric_buckets/);
  assert.match(firstRun, /CREATE TABLE IF NOT EXISTS relay_gateway_activity/);
  assert.match(firstRun, /ADD COLUMN IF NOT EXISTS installation_id_hash/);
  assert.match(firstRun, /ADD COLUMN IF NOT EXISTS installation_secret_hash/);
  assert.match(firstRun, /CREATE UNIQUE INDEX IF NOT EXISTS relay_gateways_installation_id_hash_idx/);
  assert.match(firstRun, /INSERT INTO relay_schema_migrations/);
  assert.match(firstRun, /ADD COLUMN IF NOT EXISTS status_5xx/);
  assert.match(firstRun, /CREATE TABLE IF NOT EXISTS relay_installations/);
  assert.match(firstRun, /CREATE TABLE IF NOT EXISTS relay_installation_days/);
  assert.deepEqual([...database.appliedVersions], [1, 2, 3]);

  const beforeSecondRun = database.queries.length;
  await runRelayDatabaseMigrations(database);
  const secondRun = database.queries.slice(beforeSecondRun).join("\n");
  assert.doesNotMatch(secondRun, /CREATE TABLE IF NOT EXISTS relay_gateways/);
  assert.doesNotMatch(secondRun, /ADD COLUMN IF NOT EXISTS installation_id_hash/);
  assert.doesNotMatch(secondRun, /CREATE TABLE IF NOT EXISTS relay_installations/);
});
