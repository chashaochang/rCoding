import fs from "node:fs";
import path from "node:path";
import { writeJsonFileAtomic } from "./atomic-json-file.js";
import { MAX_RUN_ENTRIES } from "./schedule-store.js";
import { boundScheduleRunOutput, finalAnswerForScheduleRun, MAX_SCHEDULE_OUTPUT_BYTES, type ScheduleRunOutput } from "./schedule-run-output.js";
import type { ScheduleRun } from "./schedule.js";
import type { SessionTimelineEntry } from "./session-history.js";

const ID = /^[a-zA-Z0-9_-]{1,160}$/;
const MAX_CACHE_ENTRIES = 32;
// JSON 对控制字符的最坏转义为六字节；文件大小先检查，再解析。
const MAX_FILE_BYTES = MAX_SCHEDULE_OUTPUT_BYTES * 6 + 1024;

/** 正文与轻量运行列表分开落盘，状态更新不重写所有历史正文。 */
export class ScheduleRunOutputStore {
  private readonly files = new Set<string>();
  private readonly cache = new Map<string, ScheduleRunOutput>();
  constructor(private readonly directory: string) {
    if (fs.existsSync(directory)) {
      for (const name of fs.readdirSync(directory)) {
        if (name.endsWith(".json") && ID.test(name.slice(0, -5))) this.files.add(name.slice(0, -5));
      }
    }
  }
  private file(id: string): string {
    if (!ID.test(id)) throw new Error("schedule_run_output_id_invalid");
    return path.join(this.directory, `${id}.json`);
  }
  private remember(id: string, output: ScheduleRunOutput): ScheduleRunOutput {
    this.cache.delete(id); this.cache.set(id, output);
    while (this.cache.size > MAX_CACHE_ENTRIES) this.cache.delete(this.cache.keys().next().value!);
    return output;
  }
  save(id: string, content: string): ScheduleRunOutput {
    const file = this.file(id);
    if (!this.files.has(id) && this.files.size >= MAX_RUN_ENTRIES) throw new Error("schedule_run_output_capacity_exceeded");
    const output = boundScheduleRunOutput(content);
    writeJsonFileAtomic(file, output, { writeFileSync: (target, body) => fs.writeFileSync(target, body, { encoding: "utf8", mode: 0o600 }) });
    this.files.add(id);
    return this.remember(id, output);
  }
  read(id: string): ScheduleRunOutput | undefined {
    const file = this.file(id), cached = this.cache.get(id);
    if (cached) return this.remember(id, cached);
    try {
      if (fs.statSync(file).size > MAX_FILE_BYTES) return undefined;
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      if (typeof value?.content !== "string" || typeof value?.truncated !== "boolean") return undefined;
      const bounded = boundScheduleRunOutput(value.content);
      this.files.add(id);
      return this.remember(id, { content: bounded.content, truncated: bounded.truncated || value.truncated });
    } catch { return undefined; }
  }
  resolve(run: ScheduleRun, readEvents: (id: string, limit: number, before?: string) => SessionTimelineEntry[]): ScheduleRunOutput | undefined {
    if (["queued", "waiting_session", "running"].includes(run.status)) return undefined;
    const saved = this.read(run.id);
    if (saved || !run.sessionId || run.resultSource === "status") return saved;
    try {
      // 旧运行可能共用后来仍在聊天的会话；从本次结束时间向前读取，不能只读最新一页。
      const ended = Date.parse(run.finishedAt ?? "");
      const before = Number.isFinite(ended) ? new Date(ended + 1).toISOString() : undefined;
      const answer = finalAnswerForScheduleRun(run, readEvents(run.sessionId, 200, before));
      if (!answer) return undefined;
      try { return this.save(run.id, answer); }
      catch { return boundScheduleRunOutput(answer); }
    } catch { return undefined; }
  }
  retain(ids: string[]): void {
    const retained = new Set(ids);
    for (const id of this.files) {
      if (retained.has(id)) continue;
      fs.rmSync(this.file(id), { force: true });
      this.files.delete(id); this.cache.delete(id);
    }
  }
}
