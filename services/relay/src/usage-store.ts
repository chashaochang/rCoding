import type { RelaySqlClient } from "./database.js";
import {
  hashIdentifier,
  UsageReportError,
  type UsageReportInput,
} from "./usage-report.js";

const DAY_RETENTION_DAYS = 400;
const CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1_000;
const CLEANUP_BATCH_SIZE = 5_000;

/**
 * 匿名安装统计写入。每次上报一个事务，写入量为 1 + App 数（最多 21 行 upsert），
 * Gateway 每天最多上报一次，因此不需要像流量统计那样做内存合并。
 */
export class RelayUsageStore {
  private lastCleanupAt = 0;

  constructor(private readonly database: RelaySqlClient) {}

  async record(report: UsageReportInput, now = new Date()): Promise<void> {
    const idHash = hashIdentifier(report.installationId);
    const secretHash = hashIdentifier(report.installationSecret);
    const timestamp = now.toISOString();
    const today = timestamp.slice(0, 10);
    const gateway = report.gateway;
    await this.database.transaction(async (transaction) => {
      // 首次上报绑定 secret；之后 secret 不匹配视为冒用，整次上报丢弃。
      const existing = await transaction.query<{ secret_hash: string | null }>(
        `SELECT secret_hash FROM relay_installations
         WHERE kind = 'gateway' AND id_hash = $1
         FOR UPDATE`,
        [idHash],
      );
      const storedSecret = existing.rows[0]?.secret_hash ?? null;
      if (storedSecret !== null && storedSecret !== secretHash) {
        throw new UsageReportError("usage_report_identity_conflict");
      }
      await transaction.query(
        `INSERT INTO relay_installations (
           kind, id_hash, secret_hash, first_seen_at, last_seen_at,
           version, platform, os_version, arch, device_model,
           memory_tier, node_major, runtime_env, relay_enabled, report_count
         ) VALUES ('gateway', $1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1)
         ON CONFLICT (kind, id_hash) DO UPDATE SET
           secret_hash = COALESCE(relay_installations.secret_hash, EXCLUDED.secret_hash),
           last_seen_at = GREATEST(relay_installations.last_seen_at, EXCLUDED.last_seen_at),
           version = EXCLUDED.version,
           platform = EXCLUDED.platform,
           os_version = EXCLUDED.os_version,
           arch = EXCLUDED.arch,
           device_model = EXCLUDED.device_model,
           memory_tier = EXCLUDED.memory_tier,
           node_major = EXCLUDED.node_major,
           runtime_env = EXCLUDED.runtime_env,
           relay_enabled = EXCLUDED.relay_enabled,
           report_count = relay_installations.report_count + 1`,
        [
          idHash,
          secretHash,
          timestamp,
          gateway.version,
          gateway.platform,
          gateway.osVersion,
          gateway.arch,
          gateway.cpuModel,
          gateway.memoryTier,
          gateway.nodeMajor,
          gateway.runtimeEnv,
          gateway.relayEnabled,
        ],
      );
      await upsertDay(transaction, "gateway", idHash, today, gateway.version, gateway.used);

      for (const app of report.apps) {
        const appSeenAt = `${app.lastSeenDay}T12:00:00.000Z`;
        await transaction.query(
          `INSERT INTO relay_installations (
             kind, id_hash, gateway_id_hash, first_seen_at, last_seen_at,
             version, build, platform, os_version, device_brand, device_model, report_count
           ) VALUES ('app', $1, $2, $3, $3, $4, $5, $6, $7, $8, $9, 1)
           ON CONFLICT (kind, id_hash) DO UPDATE SET
             gateway_id_hash = EXCLUDED.gateway_id_hash,
             first_seen_at = LEAST(relay_installations.first_seen_at, EXCLUDED.first_seen_at),
             last_seen_at = GREATEST(relay_installations.last_seen_at, EXCLUDED.last_seen_at),
             version = EXCLUDED.version,
             build = EXCLUDED.build,
             platform = EXCLUDED.platform,
             os_version = EXCLUDED.os_version,
             device_brand = EXCLUDED.device_brand,
             device_model = EXCLUDED.device_model,
             report_count = relay_installations.report_count + 1`,
          [
            app.idHash,
            idHash,
            appSeenAt,
            app.version,
            app.build,
            app.platform,
            app.osVersion,
            app.brand,
            app.model,
          ],
        );
        await upsertDay(transaction, "app", app.idHash, app.lastSeenDay, app.version, true);
      }

      if (now.getTime() - this.lastCleanupAt >= CLEANUP_INTERVAL_MS) {
        const cutoff = new Date(now.getTime() - DAY_RETENTION_DAYS * 24 * 60 * 60 * 1_000)
          .toISOString()
          .slice(0, 10);
        await transaction.query(
          `DELETE FROM relay_installation_days
           WHERE ctid IN (
             SELECT ctid FROM relay_installation_days WHERE day < $1::date LIMIT $2
           )`,
          [cutoff, CLEANUP_BATCH_SIZE],
        );
        this.lastCleanupAt = now.getTime();
      }
    });
  }
}

async function upsertDay(
  transaction: Pick<RelaySqlClient, "query">,
  kind: "gateway" | "app",
  idHash: string,
  day: string,
  version: string,
  used: boolean,
): Promise<void> {
  await transaction.query(
    `INSERT INTO relay_installation_days (kind, id_hash, day, version, used)
     VALUES ($1, $2, $3::date, $4, $5)
     ON CONFLICT (kind, day, id_hash) DO UPDATE SET
       version = EXCLUDED.version,
       used = relay_installation_days.used OR EXCLUDED.used`,
    [kind, idHash, day, version, used],
  );
}
