import {
  isLowSignalMemoryText,
  MEMORY_DAILY_DISTILL_INTERVAL_MS,
} from "./gateway-memory-capture-policy.js";
import type { MemoryEntry, MemoryStoreApi } from "./gateway-memory-types.js";

export interface MemoryDistillReport {
  scanned: number;
  merged: number;
  pruned: number;
  kept: number;
  ranAt: string;
}

const MAX_DISTILL_SCAN = 1000;
const PAGE_LIMIT = 100;
const SIMILARITY_THRESHOLD = 0.78;

function tokenizeForSimilarity(text: string): Set<string> {
  const normalized = text.normalize("NFKC").toLowerCase();
  const tokens = new Set<string>();
  for (const match of normalized.matchAll(/[a-z0-9_./:-]{2,}/g)) tokens.add(match[0]);
  for (const match of normalized.matchAll(/[\u4e00-\u9fff]{2,}/g)) {
    const seg = match[0];
    for (let i = 0; i < seg.length - 1; i += 1) tokens.add(seg.slice(i, i + 2));
  }
  return tokens;
}

export function memoryTextSimilarity(a: string, b: string): number {
  const normA = a.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  const normB = b.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;
  const setA = tokenizeForSimilarity(normA);
  const setB = tokenizeForSimilarity(normB);
  if (!setA.size || !setB.size) return 0;
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

function entryQualityScore(entry: MemoryEntry): number {
  return (entry.useCount * 10)
    + (entry.source.role === "manual" ? 25 : 0)
    + (entry.kind === "resource" ? 15 : 0)
    + Math.min(20, Math.floor(entry.text.length / 20));
}

/**
 * 参考 OpenClaw 每日萃取（Daily Consolidation / Dreaming）机制：
 * 定期或手动对记忆库做确定性提纯——合并近重复碎片、清理零引用的一次性噪声，
 * 保护所有手动创建与高频被引用的核心记忆，且不消耗额外模型 Token。
 */
export class GatewayMemoryDistiller {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<MemoryDistillReport> | undefined;
  private lastReport: MemoryDistillReport | null = null;

  constructor(
    private readonly store: MemoryStoreApi,
    private readonly options: { intervalMs?: number; now?: () => number } = {},
  ) {}

  getLastReport(): MemoryDistillReport | null {
    return this.lastReport;
  }

  start(): void {
    this.stop();
    const interval = this.options.intervalMs ?? MEMORY_DAILY_DISTILL_INTERVAL_MS;
    this.timer = setInterval(() => {
      void this.distill().catch(() => {
        console.warn("[gateway-memory] daily_distill_failed");
      });
    }, interval);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  /** 单飞执行萃取，避免定时任务与手动点击并发冲突。 */
  distill(): Promise<MemoryDistillReport> {
    if (this.running) return this.running;
    const task = this.executeDistill().finally(() => {
      if (this.running === task) this.running = undefined;
    });
    this.running = task;
    return task;
  }

  private async executeDistill(): Promise<MemoryDistillReport> {
    const entries: MemoryEntry[] = [];
    for (let offset = 0; offset < MAX_DISTILL_SCAN; offset += PAGE_LIMIT) {
      const page = await this.store.listEntries({ limit: PAGE_LIMIT, offset });
      if (!page.items.length) break;
      entries.push(...page.items);
      if (entries.length >= page.total || page.items.length < PAGE_LIMIT) break;
    }

    let pruned = 0;
    let merged = 0;
    const survivors: MemoryEntry[] = [];

    // 1. 清理零引用、非手动、非资源类的低信号噪声记忆。
    for (const entry of entries) {
      const isProtected = entry.useCount > 0 || entry.source.role === "manual" || entry.kind === "resource";
      if (!isProtected && (isLowSignalMemoryText(entry.text) || entry.kind === "temporary")) {
        try {
          await this.store.forgetEntry(entry.id, entry.version);
          pruned += 1;
          continue;
        } catch {
          // 并发版本冲突时跳过，确保幂等安全。
        }
      }
      survivors.push(entry);
    }

    // 2. 同范围同类型下按质量优先保留主条目，合并高相似度碎片。
    const groups = new Map<string, MemoryEntry[]>();
    for (const entry of survivors) {
      const key = `${entry.scope}\u0000${entry.projectId ?? ""}\u0000${entry.kind}`;
      const list = groups.get(key) ?? [];
      list.push(entry);
      groups.set(key, list);
    }

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => entryQualityScore(b) - entryQualityScore(a));
      const kept: MemoryEntry[] = [];
      for (const candidate of group) {
        const duplicateOf = kept.find((primary) => memoryTextSimilarity(primary.text, candidate.text) >= SIMILARITY_THRESHOLD);
        if (duplicateOf && candidate.source.role !== "manual") {
          try {
            await this.store.forgetEntry(candidate.id, candidate.version);
            merged += 1;
            continue;
          } catch {
            // 版本冲突时保留。
          }
        }
        kept.push(candidate);
      }
    }

    const report: MemoryDistillReport = {
      scanned: entries.length,
      merged,
      pruned,
      kept: Math.max(0, entries.length - merged - pruned),
      ranAt: new Date(this.options.now?.() ?? Date.now()).toISOString(),
    };
    this.lastReport = report;
    return report;
  }
}
