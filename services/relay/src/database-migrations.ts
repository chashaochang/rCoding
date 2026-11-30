import type { RelaySqlClient } from "./database.js";

const MIGRATION_LOCK_ID = 1_941_623_517;

const MIGRATION_ONE_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS relay_gateways (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    disabled BOOLEAN NOT NULL DEFAULT FALSE,
    last_connected_at TIMESTAMPTZ,
    last_active_at TIMESTAMPTZ,
    gateway_version TEXT,
    request_count BIGINT NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    websocket_count BIGINT NOT NULL DEFAULT 0 CHECK (websocket_count >= 0),
    bytes_from_app BIGINT NOT NULL DEFAULT 0 CHECK (bytes_from_app >= 0),
    bytes_to_app BIGINT NOT NULL DEFAULT 0 CHECK (bytes_to_app >= 0),
    error_count BIGINT NOT NULL DEFAULT 0 CHECK (error_count >= 0)
  )`,
  `CREATE INDEX IF NOT EXISTS relay_gateways_created_at_idx
    ON relay_gateways (created_at)`,
  `CREATE INDEX IF NOT EXISTS relay_gateways_last_active_at_idx
    ON relay_gateways (last_active_at)`,
  `CREATE TABLE IF NOT EXISTS relay_metric_buckets (
    granularity TEXT NOT NULL CHECK (granularity IN ('hour', 'day')),
    bucket_start TIMESTAMPTZ NOT NULL,
    request_count BIGINT NOT NULL DEFAULT 0 CHECK (request_count >= 0),
    websocket_count BIGINT NOT NULL DEFAULT 0 CHECK (websocket_count >= 0),
    bytes_from_app BIGINT NOT NULL DEFAULT 0 CHECK (bytes_from_app >= 0),
    bytes_to_app BIGINT NOT NULL DEFAULT 0 CHECK (bytes_to_app >= 0),
    error_count BIGINT NOT NULL DEFAULT 0 CHECK (error_count >= 0),
    peak_online_gateways INTEGER NOT NULL DEFAULT 0 CHECK (peak_online_gateways >= 0),
    peak_app_websockets INTEGER NOT NULL DEFAULT 0 CHECK (peak_app_websockets >= 0),
    PRIMARY KEY (granularity, bucket_start)
  )`,
  `CREATE INDEX IF NOT EXISTS relay_metric_buckets_start_idx
    ON relay_metric_buckets (bucket_start)`,
  `CREATE TABLE IF NOT EXISTS relay_gateway_activity (
    gateway_id TEXT NOT NULL REFERENCES relay_gateways(id) ON DELETE CASCADE,
    granularity TEXT NOT NULL CHECK (granularity IN ('hour', 'day')),
    bucket_start TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (gateway_id, granularity, bucket_start)
  )`,
  `CREATE INDEX IF NOT EXISTS relay_gateway_activity_bucket_idx
    ON relay_gateway_activity (granularity, bucket_start)`,
] as const;

const MIGRATION_TWO_STATEMENTS = [
  `ALTER TABLE relay_gateways
    ADD COLUMN IF NOT EXISTS installation_id_hash CHAR(64)`,
  `ALTER TABLE relay_gateways
    ADD COLUMN IF NOT EXISTS installation_secret_hash CHAR(64)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS relay_gateways_installation_id_hash_idx
    ON relay_gateways (installation_id_hash)
    WHERE installation_id_hash IS NOT NULL`,
] as const;

const QUALITY_COLUMN_NAMES = [
  "status_2xx",
  "status_3xx",
  "status_4xx",
  "status_5xx",
  "timeout_count",
  "offline_count",
  "latency_sum_ms",
  "latency_lt_100ms",
  "latency_lt_1s",
  "latency_lt_5s",
  "latency_ge_5s",
  "ws_closed_count",
  "ws_duration_sum_s",
  "gateway_connects",
] as const;

// 第 3 版：Relay 质量指标 + 匿名安装统计（Gateway / App）。
const MIGRATION_THREE_STATEMENTS = [
  ...QUALITY_COLUMN_NAMES.map((column) => `ALTER TABLE relay_metric_buckets
    ADD COLUMN IF NOT EXISTS ${column} BIGINT NOT NULL DEFAULT 0 CHECK (${column} >= 0)`),
  `CREATE TABLE IF NOT EXISTS relay_installations (
    kind TEXT NOT NULL CHECK (kind IN ('gateway', 'app')),
    id_hash CHAR(64) NOT NULL,
    secret_hash CHAR(64),
    gateway_id_hash CHAR(64),
    first_seen_at TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    build TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '',
    os_version TEXT NOT NULL DEFAULT '',
    arch TEXT NOT NULL DEFAULT '',
    device_brand TEXT NOT NULL DEFAULT '',
    device_model TEXT NOT NULL DEFAULT '',
    memory_tier TEXT NOT NULL DEFAULT '',
    node_major TEXT NOT NULL DEFAULT '',
    runtime_env TEXT NOT NULL DEFAULT '',
    relay_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    report_count BIGINT NOT NULL DEFAULT 0 CHECK (report_count >= 0),
    PRIMARY KEY (kind, id_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS relay_installations_last_seen_idx
    ON relay_installations (kind, last_seen_at)`,
  `CREATE INDEX IF NOT EXISTS relay_installations_first_seen_idx
    ON relay_installations (kind, first_seen_at)`,
  `CREATE TABLE IF NOT EXISTS relay_installation_days (
    kind TEXT NOT NULL CHECK (kind IN ('gateway', 'app')),
    id_hash CHAR(64) NOT NULL,
    day DATE NOT NULL,
    version TEXT NOT NULL DEFAULT '',
    used BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (kind, day, id_hash)
  )`,
  `CREATE INDEX IF NOT EXISTS relay_installation_days_id_idx
    ON relay_installation_days (kind, id_hash, day)`,
] as const;

const MIGRATIONS = [
  { version: 1, statements: MIGRATION_ONE_STATEMENTS },
  { version: 2, statements: MIGRATION_TWO_STATEMENTS },
  { version: 3, statements: MIGRATION_THREE_STATEMENTS },
] as const;

export async function runRelayDatabaseMigrations(
  database: RelaySqlClient,
): Promise<void> {
  await database.transaction(async (transaction) => {
    await transaction.query(
      "SELECT pg_advisory_xact_lock($1)",
      [MIGRATION_LOCK_ID],
    );
    await transaction.query(`CREATE TABLE IF NOT EXISTS relay_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const applied = await transaction.query<{ version: number }>(
      "SELECT version FROM relay_schema_migrations ORDER BY version ASC",
    );
    const appliedVersions = new Set(applied.rows.map((row) => Number(row.version)));
    for (const migration of MIGRATIONS) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }
      for (const statement of migration.statements) {
        await transaction.query(statement);
      }
      await transaction.query(
        "INSERT INTO relay_schema_migrations (version) VALUES ($1)",
        [migration.version],
      );
    }
  });
}
