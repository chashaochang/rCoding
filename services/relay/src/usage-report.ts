import { createHash } from "node:crypto";

/**
 * 匿名使用上报的协议与校验。
 * 只接受白名单字段，字符串统一截断，避免上报通道被用来夹带任意数据。
 */
export const USAGE_REPORT_MAX_BODY_BYTES = 32 * 1024;
export const USAGE_REPORT_MAX_APPS = 20;

const RUNTIME_ENVS = new Set(["native", "docker", "wsl"]);
const MEMORY_TIERS = new Set(["<8G", "8G", "16G", "32G", "64G+"]);
const APP_PLATFORMS = new Set(["android", "ios"]);
const GATEWAY_PLATFORMS = new Set(["darwin", "linux", "win32", "freebsd", "openharmony", "other"]);

export interface GatewayUsageFields {
  version: string;
  platform: string;
  osVersion: string;
  arch: string;
  cpuModel: string;
  memoryTier: string;
  nodeMajor: string;
  runtimeEnv: string;
  relayEnabled: boolean;
  used: boolean;
}

export interface AppUsageFields {
  idHash: string;
  version: string;
  build: string;
  platform: string;
  osVersion: string;
  brand: string;
  model: string;
  /** App 最近一次交给 Gateway 的日期（UTC，YYYY-MM-DD），用于按天计入活跃。 */
  lastSeenDay: string;
}

export interface UsageReportInput {
  installationId: string;
  installationSecret: string;
  gateway: GatewayUsageFields;
  apps: AppUsageFields[];
}

export class UsageReportError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

export function hashIdentifier(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function parseUsageReport(value: unknown, now = new Date()): UsageReportInput {
  const body = record(value);
  if (body.version !== 1) {
    throw new UsageReportError("usage_report_version_invalid");
  }
  const installationId = String(body.installationId ?? "");
  const installationSecret = String(body.installationSecret ?? "");
  // 与 Relay 注册使用同一套本地身份格式。
  if (!/^ri-[a-f0-9]{32}$/.test(installationId)) {
    throw new UsageReportError("usage_report_installation_invalid");
  }
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(installationSecret)) {
    throw new UsageReportError("usage_report_installation_invalid");
  }
  const gateway = record(body.gateway);
  const version = short(gateway.version, 64);
  if (!version) {
    throw new UsageReportError("usage_report_gateway_invalid");
  }
  const appsRaw = Array.isArray(body.apps) ? body.apps : [];
  if (appsRaw.length > USAGE_REPORT_MAX_APPS) {
    throw new UsageReportError("usage_report_too_many_apps");
  }
  const today = now.toISOString().slice(0, 10);
  const earliest = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1_000).toISOString().slice(0, 10);
  const seen = new Set<string>();
  const apps: AppUsageFields[] = [];
  for (const item of appsRaw) {
    const app = parseApp(item, today, earliest);
    // 同一 App 只计一次；非法条目直接忽略，不让单个坏条目拖垮整次上报。
    if (app && !seen.has(app.idHash)) {
      seen.add(app.idHash);
      apps.push(app);
    }
  }
  return {
    installationId,
    installationSecret,
    gateway: {
      version,
      platform: oneOf(gateway.platform, GATEWAY_PLATFORMS, "other"),
      osVersion: short(gateway.osVersion, 64),
      arch: short(gateway.arch, 16),
      cpuModel: short(gateway.cpuModel, 96),
      memoryTier: oneOf(gateway.memoryTier, MEMORY_TIERS, ""),
      nodeMajor: /^\d{1,3}$/.test(String(gateway.nodeMajor ?? "")) ? String(gateway.nodeMajor) : "",
      runtimeEnv: oneOf(gateway.runtimeEnv, RUNTIME_ENVS, "native"),
      relayEnabled: gateway.relayEnabled === true,
      used: gateway.used === true,
    },
    apps,
  };
}

function parseApp(value: unknown, today: string, earliest: string): AppUsageFields | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  const app = value as Record<string, unknown>;
  const installId = String(app.installId ?? "");
  const version = short(app.version, 32);
  const platform = oneOf(app.platform, APP_PLATFORMS, "");
  const lastSeenDay = String(app.lastSeenDay ?? "");
  if (
    !/^ai-[a-f0-9]{32}$/.test(installId)
    || !version
    || !platform
    || !/^\d{4}-\d{2}-\d{2}$/.test(lastSeenDay)
    || lastSeenDay > today
    || lastSeenDay < earliest
  ) {
    return undefined;
  }
  return {
    idHash: hashIdentifier(installId),
    version,
    build: short(app.build, 16),
    platform,
    osVersion: short(app.osVersion, 32),
    brand: short(app.brand, 32),
    model: short(app.model, 48),
    lastSeenDay,
  };
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new UsageReportError("usage_report_invalid");
  }
  return value as Record<string, unknown>;
}

/** 只保留可打印字符并截断，防止控制字符或超长内容进入数据库与后台。 */
function short(value: unknown, maxLength: number): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/[^\x20-\x7e\u00a0-\uffff]/g, "").trim().slice(0, maxLength);
}

function oneOf(value: unknown, allowed: ReadonlySet<string>, fallback: string): string {
  return typeof value === "string" && allowed.has(value) ? value : fallback;
}
