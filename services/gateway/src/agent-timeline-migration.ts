import fs from "node:fs";
import { Worker } from "node:worker_threads";

const waiting = new Map<string, { root: string; sessionId: string; error?: Error; retryAfter?: number }>();
let active = false;

export class AgentTimelineMigrationPendingError extends Error {
  constructor() { super("agent_timeline_migration_pending"); }
}

/** v1 单文件和 v2 页面历史在单个受限 worker 中迁移，HTTP 主线程不全量解析。 */
export function requestTimelineMigration(root: string, sessionId: string): never {
  const key = `${root}\0${sessionId}`;
  const existing = waiting.get(key);
  if (existing?.error) {
    if (Date.now() < (existing.retryAfter ?? 0)) throw new Error("agent_timeline_migration_failed");
    existing.error = undefined;
    startNext();
  }
  if (!existing) {
    if (waiting.size >= 16) throw new Error("agent_timeline_migration_busy");
    waiting.set(key, { root, sessionId });
    startNext();
  }
  throw new AgentTimelineMigrationPendingError();
}

function startNext(): void {
  if (active) return;
  const next = [...waiting].find(([, state]) => !state.error);
  if (!next) return;
  const [key, state] = next;
  active = true;
  const js = new URL("./agent-timeline-migration-worker.js", import.meta.url);
  const workerData = { root: state.root, sessionId: state.sessionId };
  const options = { workerData, resourceLimits: { maxOldGenerationSizeMb: 128, stackSizeMb: 4 } };
  const worker = fs.existsSync(js)
    ? new Worker(js, options)
    : new Worker(`import(${JSON.stringify(import.meta.resolve("tsx/esm/api"))}).then(({tsImport}) => tsImport(${JSON.stringify(new URL("./agent-timeline-migration-worker.ts", import.meta.url).href)}, ${JSON.stringify(import.meta.url)}))`, { ...options, eval: true });
  const timeout = setTimeout(() => {
    state.error = new Error("agent_timeline_migration_timeout");
    void worker.terminate();
  }, 120_000);
  timeout.unref();
  worker.on("error", (error) => { state.error = error; });
  worker.on("exit", (code) => {
    clearTimeout(timeout);
    if (code === 0 && !state.error) waiting.delete(key);
    else {
      state.error ??= new Error("agent_timeline_migration_failed");
      state.retryAfter = Date.now() + 30_000;
    }
    active = false;
    startNext();
  });
}
