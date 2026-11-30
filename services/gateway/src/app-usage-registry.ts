import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** App 交给 Gateway 的匿名信息，随下一次 Gateway 上报一起发给 Relay。 */
export interface AppUsageEntry {
  installId: string;
  version: string;
  build: string;
  platform: "android" | "ios";
  osVersion: string;
  brand: string;
  model: string;
  lastSeenDay: string;
}

export const APP_USAGE_MAX_ENTRIES = 20;
const RETENTION_DAYS = 30;

export class AppUsageInputError extends Error {}

/**
 * 最近 30 天见过的 App，最多 20 个；数据量固定很小，整体读写一个 JSON 文件即可。
 * 写入串行化，避免并发上报时互相覆盖。
 */
export class AppUsageRegistry {
  private entries: AppUsageEntry[] | undefined;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async record(value: unknown, now = new Date()): Promise<void> {
    const entry = parseAppUsageInput(value, now);
    await this.enqueue(async () => {
      const current = (await this.load()).filter((item) => item.installId !== entry.installId);
      current.push(entry);
      this.entries = prune(current, now);
      await this.persist(this.entries);
    });
  }

  async list(now = new Date()): Promise<AppUsageEntry[]> {
    return prune(await this.load(), now);
  }

  private async load(): Promise<AppUsageEntry[]> {
    if (this.entries) {
      return this.entries;
    }
    try {
      const decoded = JSON.parse(await fs.readFile(this.filePath, "utf8")) as { apps?: unknown };
      const apps = Array.isArray(decoded.apps) ? decoded.apps : [];
      this.entries = apps.flatMap((item) => {
        try {
          const lastSeenDay = String((item as Record<string, unknown>).lastSeenDay ?? "");
          return [{ ...parseAppUsageInput(item), lastSeenDay }];
        } catch {
          return [];
        }
      }).filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.lastSeenDay));
    } catch {
      // 文件缺失或损坏时从空开始，统计数据丢失不影响任何功能。
      this.entries = [];
    }
    return this.entries;
  }

  private async persist(entries: AppUsageEntry[]): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}-${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        temporaryPath,
        `${JSON.stringify({ version: 1, apps: entries }, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await fs.rename(temporaryPath, this.filePath);
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.catch(() => undefined);
    return next;
  }
}

export function parseAppUsageInput(value: unknown, now = new Date()): AppUsageEntry {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new AppUsageInputError("app_usage_invalid");
  }
  const record = value as Record<string, unknown>;
  const installId = String(record.installId ?? "");
  const platform = String(record.platform ?? "");
  const version = text(record.version, 32);
  if (!/^ai-[a-f0-9]{32}$/.test(installId) || (platform !== "android" && platform !== "ios") || !version) {
    throw new AppUsageInputError("app_usage_invalid");
  }
  return {
    installId,
    version,
    build: text(record.build, 16),
    platform,
    osVersion: text(record.osVersion, 32),
    brand: text(record.brand, 32),
    model: text(record.model, 48),
    lastSeenDay: now.toISOString().slice(0, 10),
  };
}

function prune(entries: AppUsageEntry[], now: Date): AppUsageEntry[] {
  const earliest = new Date(now.getTime() - RETENTION_DAYS * 24 * 60 * 60 * 1_000)
    .toISOString()
    .slice(0, 10);
  return entries
    .filter((item) => item.lastSeenDay >= earliest)
    .sort((left, right) => right.lastSeenDay.localeCompare(left.lastSeenDay))
    .slice(0, APP_USAGE_MAX_ENTRIES);
}

function text(value: unknown, maxLength: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, "").trim().slice(0, maxLength) : "";
}
