import type { RelaySqlClient } from "./database.js";

export type UsageKind = "gateway" | "app";
export type UsageRange = "7d" | "30d" | "90d";

const RANGE_DAYS: Record<UsageRange, number> = { "7d": 7, "30d": 30, "90d": 90 };
const DISTRIBUTION_LIMIT = 12;

export interface UsageDistributionRow {
  label: string;
  count: number;
}

export interface UsageKindSummary {
  total: number;
  dau: number;
  wau: number;
  mau: number;
  newInRange: number;
  retention7d: number | null;
  retention30d: number | null;
  latestVersion: string;
  latestVersionShare: number | null;
}

export interface UsageOverviewResponse {
  range: UsageRange;
  generatedAt: string;
  gateway: UsageKindSummary & { relayEnabledShare: number | null; usedShare7d: number | null };
  app: UsageKindSummary;
  daily: Array<{
    day: string;
    gatewayActive: number;
    gatewayNew: number;
    appActive: number;
    appNew: number;
  }>;
  distributions: {
    gatewayVersion: UsageDistributionRow[];
    gatewayOs: UsageDistributionRow[];
    gatewayArch: UsageDistributionRow[];
    gatewayCpu: UsageDistributionRow[];
    gatewayRuntime: UsageDistributionRow[];
    gatewayMemory: UsageDistributionRow[];
    appVersion: UsageDistributionRow[];
    appPlatform: UsageDistributionRow[];
    appOs: UsageDistributionRow[];
    appBrand: UsageDistributionRow[];
    appModel: UsageDistributionRow[];
  };
}

export function parseUsageRange(value: string | null): UsageRange | undefined {
  return value === "7d" || value === "30d" || value === "90d" ? value : undefined;
}

/**
 * 运营查询：所有聚合在 PostgreSQL 内完成，单次请求固定约 20 条查询，
 * 分布结果限制 Top N，返回体大小与用户数无关。
 */
export class RelayUsageQuery {
  constructor(private readonly database: RelaySqlClient) {}

  async get(range: UsageRange, now = new Date()): Promise<UsageOverviewResponse> {
    const today = utcDay(now);
    const rangeDays = RANGE_DAYS[range];
    const rangeStart = addDays(today, -(rangeDays - 1));
    // 分布只统计最近 30 天活跃的安装，避免早已流失的旧版本长期占据榜单。
    const activeSince = addDays(today, -29).toISOString();

    const [gateway, app, daily, gatewayExtra, distributions] = await Promise.all([
      this.kindSummary("gateway", today, rangeStart),
      this.kindSummary("app", today, rangeStart),
      this.daily(rangeStart, rangeDays),
      this.gatewayExtra(today),
      this.distributions(activeSince),
    ]);

    return {
      range,
      generatedAt: now.toISOString(),
      gateway: { ...gateway, ...gatewayExtra },
      app,
      daily,
      distributions,
    };
  }

  private async kindSummary(kind: UsageKind, today: Date, rangeStart: Date): Promise<UsageKindSummary> {
    const d = (offset: number) => isoDay(addDays(today, offset));
    const [counts, retention7, retention30, latest] = await Promise.all([
      this.database.query<Record<string, string | number>>(
        `SELECT
           (SELECT COUNT(*) FROM relay_installations WHERE kind = $1) AS total,
           (SELECT COUNT(*) FROM relay_installations WHERE kind = $1 AND first_seen_at >= $2::timestamptz) AS new_in_range,
           COUNT(DISTINCT id_hash) FILTER (WHERE day = $3::date) AS dau,
           COUNT(DISTINCT id_hash) FILTER (WHERE day >= $4::date) AS wau,
           COUNT(DISTINCT id_hash) AS mau
         FROM relay_installation_days
         WHERE kind = $1 AND day >= $5::date`,
        [kind, rangeStart.toISOString(), d(0), d(-6), d(-29)],
      ),
      this.retention(kind, d(-13), d(-7), d(-6)),
      this.retention(kind, d(-59), d(-30), d(-29)),
      this.database.query<{ version: string; total: string | number; on_latest: string | number }>(
        // 最新版本按语义版本数字排序取最大，再算最近 7 天活跃中的覆盖率。
        `WITH recent AS (
           SELECT DISTINCT ON (id_hash) id_hash, version
           FROM relay_installation_days
           WHERE kind = $1 AND day >= $2::date AND version <> ''
           ORDER BY id_hash, day DESC
         ), latest AS (
           SELECT version FROM recent
           WHERE version ~ '^[0-9]+(\\.[0-9]+)*$'
           ORDER BY string_to_array(version, '.')::int[] DESC
           LIMIT 1
         )
         SELECT
           COALESCE((SELECT version FROM latest), '') AS version,
           COUNT(*) AS total,
           COUNT(*) FILTER (WHERE version = (SELECT version FROM latest)) AS on_latest
         FROM recent`,
        [kind, d(-6)],
      ),
    ]);
    const row = counts.rows[0] ?? {};
    const latestRow = latest.rows[0];
    const latestTotal = toCount(latestRow?.total);
    return {
      total: toCount(row.total),
      dau: toCount(row.dau),
      wau: toCount(row.wau),
      mau: toCount(row.mau),
      newInRange: toCount(row.new_in_range),
      retention7d: retention7,
      retention30d: retention30,
      latestVersion: latestRow?.version ?? "",
      latestVersionShare: latestTotal > 0 ? toCount(latestRow?.on_latest) / latestTotal : null,
    };
  }

  /** 留存：在 [cohortStart, cohortEnd) 新增的安装中，activeSince 之后仍有活跃的比例。 */
  private async retention(
    kind: UsageKind,
    cohortStart: string,
    cohortEnd: string,
    activeSince: string,
  ): Promise<number | null> {
    const result = await this.database.query<{ cohort: string | number; retained: string | number }>(
      `SELECT
         COUNT(*) AS cohort,
         COUNT(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM relay_installation_days d
           WHERE d.kind = i.kind AND d.id_hash = i.id_hash AND d.day >= $4::date
         )) AS retained
       FROM relay_installations i
       WHERE i.kind = $1
         AND i.first_seen_at >= $2::timestamptz
         AND i.first_seen_at < $3::timestamptz`,
      [kind, `${cohortStart}T00:00:00.000Z`, `${cohortEnd}T00:00:00.000Z`, activeSince],
    );
    const cohort = toCount(result.rows[0]?.cohort);
    return cohort > 0 ? toCount(result.rows[0]?.retained) / cohort : null;
  }

  private async daily(rangeStart: Date, days: number): Promise<UsageOverviewResponse["daily"]> {
    const [active, created] = await Promise.all([
      this.database.query<{ day: string | Date; kind: UsageKind; count: string | number }>(
        `SELECT day, kind, COUNT(*) AS count
         FROM relay_installation_days
         WHERE day >= $1::date
         GROUP BY day, kind`,
        [isoDay(rangeStart)],
      ),
      this.database.query<{ day: string | Date; kind: UsageKind; count: string | number }>(
        `SELECT (first_seen_at AT TIME ZONE 'UTC')::date AS day, kind, COUNT(*) AS count
         FROM relay_installations
         WHERE first_seen_at >= $1::timestamptz
         GROUP BY 1, kind`,
        [rangeStart.toISOString()],
      ),
    ]);
    const points = Array.from({ length: days }, (_, index) => ({
      day: isoDay(addDays(rangeStart, index)),
      gatewayActive: 0,
      gatewayNew: 0,
      appActive: 0,
      appNew: 0,
    }));
    const byDay = new Map(points.map((point) => [point.day, point]));
    for (const row of active.rows) {
      const point = byDay.get(dayString(row.day));
      if (point) point[row.kind === "gateway" ? "gatewayActive" : "appActive"] = toCount(row.count);
    }
    for (const row of created.rows) {
      const point = byDay.get(dayString(row.day));
      if (point) point[row.kind === "gateway" ? "gatewayNew" : "appNew"] = toCount(row.count);
    }
    return points;
  }

  private async gatewayExtra(today: Date): Promise<{
    relayEnabledShare: number | null;
    usedShare7d: number | null;
  }> {
    const since = isoDay(addDays(today, -6));
    const result = await this.database.query<Record<string, string | number>>(
      `SELECT
         COUNT(*) AS active,
         COUNT(*) FILTER (WHERE i.relay_enabled) AS relay_enabled,
         COUNT(*) FILTER (WHERE EXISTS (
           SELECT 1 FROM relay_installation_days u
           WHERE u.kind = 'gateway' AND u.id_hash = i.id_hash AND u.day >= $1::date AND u.used
         )) AS used
       FROM relay_installations i
       WHERE i.kind = 'gateway' AND i.last_seen_at >= $2::timestamptz`,
      [since, `${since}T00:00:00.000Z`],
    );
    const row = result.rows[0] ?? {};
    const active = toCount(row.active);
    return {
      relayEnabledShare: active > 0 ? toCount(row.relay_enabled) / active : null,
      usedShare7d: active > 0 ? toCount(row.used) / active : null,
    };
  }

  private async distributions(activeSince: string): Promise<UsageOverviewResponse["distributions"]> {
    const query = (kind: UsageKind, expression: string) => this.database.query<{
      label: string;
      count: string | number;
    }>(
      // expression 只来自下方常量，不含外部输入。
      `SELECT ${expression} AS label, COUNT(*) AS count
       FROM relay_installations
       WHERE kind = $1 AND last_seen_at >= $2::timestamptz
       GROUP BY 1
       ORDER BY count DESC, label ASC
       LIMIT ${DISTRIBUTION_LIMIT}`,
      [kind, activeSince],
    ).then((result) => result.rows.map((row) => ({
      label: row.label || "未知",
      count: toCount(row.count),
    })));
    const [
      gatewayVersion,
      gatewayOs,
      gatewayArch,
      gatewayCpu,
      gatewayRuntime,
      gatewayMemory,
      appVersion,
      appPlatform,
      appOs,
      appBrand,
      appModel,
    ] = await Promise.all([
      query("gateway", "version"),
      // Gateway 上报的 os_version 已含系统名（如 macOS 15.5），缺失时退回平台名。
      query("gateway", "COALESCE(NULLIF(os_version, ''), platform)"),
      query("gateway", "arch"),
      query("gateway", "device_model"),
      query("gateway", "runtime_env"),
      query("gateway", "memory_tier"),
      query("app", "version"),
      query("app", "platform"),
      query("app", "NULLIF(TRIM(CASE platform WHEN 'ios' THEN 'iOS' WHEN 'android' THEN 'Android' ELSE platform END || ' ' || os_version), '')"),
      query("app", "device_brand"),
      query("app", "device_model"),
    ]);
    return {
      gatewayVersion,
      gatewayOs,
      gatewayArch,
      gatewayCpu,
      gatewayRuntime,
      gatewayMemory,
      appVersion,
      appPlatform,
      appOs,
      appBrand,
      appModel: appModel.map((row) => ({ ...row, label: displayDeviceModel(row.label) })),
    };
  }
}

/** iOS 上报的是机型代号（如 iPhone16,1），这里换成用户熟悉的名称；未收录的保持原样。 */
const IOS_MODEL_NAMES: Record<string, string> = {
  "iPhone12,1": "iPhone 11",
  "iPhone12,3": "iPhone 11 Pro",
  "iPhone12,5": "iPhone 11 Pro Max",
  "iPhone12,8": "iPhone SE (2nd)",
  "iPhone13,1": "iPhone 12 mini",
  "iPhone13,2": "iPhone 12",
  "iPhone13,3": "iPhone 12 Pro",
  "iPhone13,4": "iPhone 12 Pro Max",
  "iPhone14,2": "iPhone 13 Pro",
  "iPhone14,3": "iPhone 13 Pro Max",
  "iPhone14,4": "iPhone 13 mini",
  "iPhone14,5": "iPhone 13",
  "iPhone14,6": "iPhone SE (3rd)",
  "iPhone14,7": "iPhone 14",
  "iPhone14,8": "iPhone 14 Plus",
  "iPhone15,2": "iPhone 14 Pro",
  "iPhone15,3": "iPhone 14 Pro Max",
  "iPhone15,4": "iPhone 15",
  "iPhone15,5": "iPhone 15 Plus",
  "iPhone16,1": "iPhone 15 Pro",
  "iPhone16,2": "iPhone 15 Pro Max",
  "iPhone17,1": "iPhone 16 Pro",
  "iPhone17,2": "iPhone 16 Pro Max",
  "iPhone17,3": "iPhone 16",
  "iPhone17,4": "iPhone 16 Plus",
  "iPhone17,5": "iPhone 16e",
  "iPhone18,1": "iPhone 17 Pro",
  "iPhone18,2": "iPhone 17 Pro Max",
  "iPhone18,3": "iPhone 17",
  "iPhone18,4": "iPhone Air",
};

export function displayDeviceModel(model: string): string {
  return IOS_MODEL_NAMES[model] ?? model;
}

function utcDay(date: Date): Date {
  const value = new Date(date);
  value.setUTCHours(0, 0, 0, 0);
  return value;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1_000);
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function dayString(value: string | Date): string {
  if (value instanceof Date) {
    // pg 把 DATE 解析为本地零点，按本地日期取年月日才不会错位一天。
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return value.slice(0, 10);
}

function toCount(value: string | number | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
