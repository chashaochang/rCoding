import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { MemorySettings, MemoryEntryInput, MemoryEntry, MemoryJob, MemoryJobInput, MemoryJobFinish, MemoryJobState, MemoryStats } from "./gateway-memory-types.js";
import { pageBounds } from "./gateway-memory-repository-schema.js";
import { MEMORY_CAPTURE_MAX_BYTES, MEMORY_CAPTURE_MAX_TURNS } from "./gateway-memory-capture-policy.js";
import { checkedProjectCandidate } from "./project-memory-repository.js";

const UNKNOWN_USAGE = { inputTokens: null,outputTokens: null,cachedInputTokens: null };
const states: MemoryJobState[] = ["pending","running","completed","failed","discarded","paused"];
type Hooks = { settings(): MemorySettings; save(input: MemoryEntryInput,id?: string,version?: number): MemoryEntry; suppressed(input: MemoryEntryInput): boolean };

export class GatewayMemoryJobRepository {
  constructor(private readonly db: DatabaseSync, private readonly hooks: Hooks) {}
  private transaction<T>(run: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const result = run(); this.db.exec("COMMIT"); return result; } catch (error) { this.db.exec("ROLLBACK"); throw error; }
  }
  private put(job: MemoryJob): void {
    if (job.evidenceWindow && job.state === "discarded") { job.text = ""; job.source.excerpt = ""; }
    this.db.prepare("UPDATE jobs SET state=?,started_at=?,json=? WHERE id=?").run(job.state,job.startedAt,JSON.stringify(job),job.id);
  }
  private get(id: string): MemoryJob | null {
    const row = this.db.prepare("SELECT json FROM jobs WHERE id=?").get(id);
    return row ? JSON.parse(row.json as string) : null;
  }
  private valid(job: MemoryJob,settings: MemorySettings): boolean {
    // 升级前排队或在途的检查任务也不得入库；finishJob 仍结算实际已发生的用量。
    if (job.source.projectEvidence?.kind === "check") return false;
    const sources = job.captureTurns?.length ? job.captureTurns.map(turn => turn.source) : [job.source];
    return job.policyRevision === settings.revision && settings.mode !== "off" && (job.reason !== "automatic" || settings.mode === "automatic") && job.providerId === settings.providerId && job.model === settings.model && !!job.text
      && sources.every(source => !this.db.prepare("SELECT 1 FROM tombstones WHERE key=?").get(`source:${source.eventId}`));
  }
  private validateCapture(input: MemoryJobInput): void {
    if (input.captureKey === undefined && input.captureTurns === undefined && input.readyAt === undefined) return;
    const turn = input.captureTurns?.[0];
    if (input.reason !== "automatic" || typeof input.captureKey !== "string" || !input.captureKey || input.captureKey.length > 128
      || !Array.isArray(input.captureTurns) || input.captureTurns.length !== 1 || !turn
      || turn.text !== input.text || Buffer.byteLength(turn.text,"utf8") > MEMORY_CAPTURE_MAX_BYTES
      || turn.source.eventId !== input.source.eventId || turn.source.role !== "user" || input.source.role !== "user"
      || !input.source.sessionId || turn.source.sessionId !== input.source.sessionId || turn.source.turnId !== input.source.turnId
      || turn.source.observedAt !== input.source.observedAt || turn.source.excerpt !== input.source.excerpt
      || typeof input.readyAt !== "string" || !Number.isFinite(Date.parse(input.readyAt))) throw new Error("memory_job_invalid");
  }
  private rememberSource(input: MemoryJobInput, jobId: string): void {
    this.db.prepare("INSERT INTO job_sources(dedupe_key,job_id,source_id) VALUES(?,?,?)").run(input.dedupeKey,jobId,input.source.eventId);
  }
  private appendCapture(input: MemoryJobInput, now: string): MemoryJob | null {
    if (!input.captureKey || !input.captureTurns) return null;
    // active 队列最多 200 项，匹配只读取 pending 索引中的有界窗口，不扫描历史正文。
    for (const row of this.db.prepare("SELECT json FROM jobs WHERE state='pending' ORDER BY created_at DESC,id LIMIT 200").all()) {
      const job: MemoryJob = JSON.parse(row.json as string);
      if (job.captureKey !== input.captureKey || !job.captureTurns?.length || !job.readyAt || job.readyAt <= now
        || job.captureTurns.length >= MEMORY_CAPTURE_MAX_TURNS || job.projectId !== input.projectId
        || job.policyRevision !== input.policyRevision || job.providerId !== input.providerId || job.model !== input.model
        || job.source.sessionId !== input.source.sessionId || job.reason !== "automatic") continue;
      const turns = [...job.captureTurns,...input.captureTurns];
      const text = turns.map(turn => turn.text).join("\n");
      if (Buffer.byteLength(text,"utf8") > MEMORY_CAPTURE_MAX_BYTES) {
        // 大输入另开一批，已缓冲的原文提前可领取；不截掉旧轮次来腾出空间。
        job.readyAt = now; this.put(job); return null;
      }
      job.captureTurns = turns; job.text = text;
      job.readyAt = turns.length >= MEMORY_CAPTURE_MAX_TURNS || Buffer.byteLength(text,"utf8") === MEMORY_CAPTURE_MAX_BYTES ? now : input.readyAt;
      job.reservedTokens = Math.max(job.reservedTokens,input.reservedTokens);
      this.put(job); this.rememberSource(input,job.id);
      return job;
    }
    return null;
  }
  private clearInput(job: MemoryJob,errorCode: string): void {
    job.text = ""; job.source.excerpt = "";
    if (job.captureTurns) job.captureTurns = [];
    if (job.state === "pending" || job.state === "paused") {
      job.state = "discarded"; job.errorCode = errorCode; job.finishedAt = new Date().toISOString();
    }
    this.put(job);
  }
  /** 后续拒绝记忆只撤销该捕获窗口，不删除正式条目；在途请求仍须结算真实用量。 */
  discardCaptureJobs(captureKey: string): void {
    if (!captureKey || captureKey.length > 128) throw new Error("memory_job_invalid");
    this.transaction(() => {
      for (const row of this.db.prepare("SELECT json FROM jobs WHERE state IN ('pending','running','paused') LIMIT 200").all()) {
        const job: MemoryJob = JSON.parse(row.json as string);
        if (job.captureKey === captureKey) this.clearInput(job,"memory_capture_cancelled");
      }
    });
  }
  /** 遗忘批次中任意来源时清理整个批次原文，匿名幂等账本仍保留。调用方持有事务。 */
  forgetSource(sourceId: string): void {
    const rows = this.db.prepare(`SELECT j.id,j.json FROM job_sources s JOIN jobs j ON j.id=s.job_id WHERE s.source_id=?
      UNION SELECT id,json FROM jobs WHERE source_id=?`).all(sourceId,sourceId);
    for (const row of rows) {
      const job: MemoryJob = JSON.parse(row.json as string);
      this.clearInput(job,"memory_forgotten");
    }
  }
  /** 策略变更同步清理最多 200 个排队任务，关闭模式也不会遗留不可恢复的队列。 */
  discardInvalidQueuedJobs(discardPaused = false): void {
    const settings = this.hooks.settings();
    for (const row of this.db.prepare("SELECT json FROM jobs WHERE state IN ('pending','paused') ORDER BY created_at,id LIMIT 200").all()) {
      const job: MemoryJob = JSON.parse(row.json as string);
      const valid = this.valid(job,settings);
      if (valid && !(discardPaused && job.state === "paused")) continue;
      job.errorCode = valid ? "memory_job_paused_no_retry" : "memory_policy_changed";
      job.state = "discarded"; job.finishedAt = new Date().toISOString(); this.put(job);
    }
  }
  enqueueJob(input: MemoryJobInput): MemoryJob | null {
    return this.transaction(() => {
      const existing = this.db.prepare("SELECT j.json FROM job_sources s JOIN jobs j ON j.id=s.job_id WHERE s.dedupe_key=?").get(input.dedupeKey)
        ?? this.db.prepare("SELECT json FROM jobs WHERE dedupe_key=?").get(input.dedupeKey);
      if (existing) return JSON.parse(existing.json as string);
      if (input.text.length > 48_000 || input.source.excerpt.length > 12_000 || !Number.isSafeInteger(input.reservedTokens) || input.reservedTokens < 0 || input.reservedTokens > 100_000) throw new Error("memory_job_invalid");
      this.validateCapture(input);
      const now = new Date().toISOString();
      const job: MemoryJob = { ...input,id: randomUUID(),state: "pending",createdAt: now,startedAt: null,finishedAt: null,usage: { ...UNKNOWN_USAGE },savedCount: 0,errorCode: null };
      if (!this.valid(job,this.hooks.settings())) return null;
      const merged = this.appendCapture(input,now);
      if (merged) return merged;
      if (Number(this.db.prepare("SELECT coalesce(sum(count),0) AS count FROM job_counts WHERE state IN ('pending','running','paused')").get()!.count) >= 200) return null;
      if (job.captureTurns && Buffer.byteLength(job.text,"utf8") === MEMORY_CAPTURE_MAX_BYTES) job.readyAt = now;
      this.db.prepare("INSERT INTO jobs(id,dedupe_key,state,source_id,created_at,json) VALUES(?,?,?,?,?,?)").run(job.id,job.dedupeKey,job.state,job.source.eventId,job.createdAt,JSON.stringify(job));
      this.rememberSource(input,job.id);
      return job;
    });
  }
  claimJob(): MemoryJob | null {
    return this.transaction(() => {
      this.discardInvalidQueuedJobs(true);
      if (this.db.prepare("SELECT 1 FROM jobs WHERE state='running' LIMIT 1").get()) return null;
      const settings = this.hooks.settings();
      for (const row of this.db.prepare("SELECT json FROM jobs WHERE state='pending' ORDER BY created_at,id LIMIT 200").all()) {
        const job: MemoryJob = JSON.parse(row.json as string);
        if (!this.valid(job,settings)) {
          job.state = "discarded"; job.finishedAt = new Date().toISOString(); job.errorCode = "memory_policy_changed"; this.put(job); continue;
        }
        if (job.readyAt && job.readyAt > new Date().toISOString()) continue;
        const budget = this.db.prepare("SELECT budget_used FROM job_monthly_usage WHERE month=?").get(new Date().toISOString().slice(0,7));
        if (settings.monthlyTokenBudget > 0 && Number(budget?.budget_used ?? 0) + job.reservedTokens > settings.monthlyTokenBudget) return null;
        job.state = "running"; job.startedAt = new Date().toISOString(); this.put(job); return job;
      }
      return null;
    });
  }
  finishJob(input: MemoryJobFinish): MemoryJob {
    return this.transaction(() => {
      const job = this.get(input.id);
      if (!job) throw new Error("memory_job_not_found");
      if (job.state !== "running") return job;
      for (const value of Object.values(input.usage)) if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error("memory_usage_invalid");
      job.usage = input.usage;
      job.state = input.state;
      job.errorCode = input.errorCode ?? null;
      job.finishedAt = new Date().toISOString();
      if (!this.valid(job,this.hooks.settings())) { job.state = "discarded"; job.errorCode = "memory_policy_changed"; }
      if (job.state === "completed") {
        if ((input.candidates?.length ?? 0) > 8) { job.state = "failed"; job.errorCode = "memory_candidates_invalid"; }
        for (const proposed of job.state === "completed" ? input.candidates ?? [] : []) {
          const candidate = checkedProjectCandidate(this.db,job,proposed);
          if (!candidate) continue;
          const source = candidate.entry.source;
          const turn = (job.captureTurns ?? [{ text: job.text,source: job.source }]).find(item => item.source.eventId === source.eventId);
          if (!turn || source.role !== turn.source.role || source.sessionId !== turn.source.sessionId || source.turnId !== turn.source.turnId
            || source.observedAt !== turn.source.observedAt || !source.excerpt || !turn.text.includes(source.excerpt)
            || candidate.entry.projectId !== (candidate.entry.scope === "project" ? job.projectId : null) || this.hooks.suppressed(candidate.entry)) continue;
          // 仅阻止同范围的完全重复新增；纠正仍依赖目标版本校验，不做自行猜测的语义合并。
          if (!candidate.targetId && this.db.prepare("SELECT 1 FROM entries WHERE scope=? AND coalesce(project_id,'')=? AND json_extract(json,'$.text')=? LIMIT 1")
            .get(candidate.entry.scope,candidate.entry.projectId ?? "",candidate.entry.text)) continue;
          // 保存点使单条并发纠错冲突只丢弃该候选；调用计量仍会入账。
          this.db.exec("SAVEPOINT candidate");
          try { this.hooks.save(candidate.entry,candidate.targetId,candidate.expectedVersion); this.db.exec("RELEASE candidate"); job.savedCount++; }
          catch { this.db.exec("ROLLBACK TO candidate; RELEASE candidate"); }
        }
      }
      this.put(job);
      return job;
    });
  }
  listJobs(query?: { limit?: number; offset?: number; state?: MemoryJobState }) {
    const bounds = pageBounds(query);
    const limit = Math.min(50,bounds.limit),offset = Math.min(100_000,bounds.offset);
    const where = query?.state ? " WHERE state=?" : "";
    const args = query?.state ? [query.state] : [];
    const total = Number(query?.state ? this.db.prepare("SELECT count FROM job_counts WHERE state=?").get(query.state)?.count ?? 0 : this.db.prepare("SELECT coalesce(sum(count),0) AS count FROM job_counts").get()!.count);
    const items: MemoryJob[] = this.db.prepare(`SELECT json FROM jobs${where} ORDER BY created_at DESC,id LIMIT ? OFFSET ?`).all(...args,limit,offset).map((row) => JSON.parse(row.json as string));
    return { items,total,limit,offset };
  }
  recoverJobs(): void {
    this.transaction(() => {
      for (const row of this.db.prepare("SELECT json FROM jobs WHERE state='running'").all()) {
        const job: MemoryJob = JSON.parse(row.json as string);
        job.state = "failed"; job.errorCode = "memory_job_interrupted"; job.finishedAt = new Date().toISOString(); job.usage = { ...UNKNOWN_USAGE }; this.put(job);
      }
      this.discardInvalidQueuedJobs(true);
    });
  }
  stats(): Pick<MemoryStats,"jobs" | "usage" | "month" | "monthlyTokenBudget"> {
    const jobs = Object.fromEntries(states.map((state) => [state,0])) as MemoryStats["jobs"];
    for (const row of this.db.prepare("SELECT state,count FROM job_counts").all()) jobs[row.state as MemoryJobState] = Number(row.count);
    const month = new Date().toISOString().slice(0,7);
    const row = this.db.prepare("SELECT * FROM job_monthly_usage WHERE month=?").get(month);
    return { jobs,month,monthlyTokenBudget: this.hooks.settings().monthlyTokenBudget,usage: {
      inputTokens: Number(row?.input_count ?? 0) ? Number(row!.input_tokens) : null,
      outputTokens: Number(row?.output_count ?? 0) ? Number(row!.output_tokens) : null,
      cachedInputTokens: Number(row?.cached_count ?? 0) ? Number(row!.cached_tokens) : null,
      measuredJobs: Number(row?.measured_jobs ?? 0),unknownJobs: Number(row?.unknown_jobs ?? 0),budgetUsedTokens: Number(row?.budget_used ?? 0),
    } };
  }
}
