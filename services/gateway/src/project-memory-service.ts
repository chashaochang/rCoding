import path from "node:path";
import { evidenceJob, evidenceKey } from "./project-memory-curation.js";
import { currentFileDigest, fileStillCurrent } from "./project-memory-files.js";
import { ProjectMemoryRuntime, permitsEvidence, type EvidenceAccess } from "./project-memory-runtime.js";
import type { MemoryEntry, MemoryJob, MemoryStoreApi } from "./gateway-memory-types.js";

export function projectCapture(store: MemoryStoreApi, access: EvidenceAccess, wake: () => void) {
  return new ProjectMemoryRuntime(access, async (window, fact) => {
    const [config, project] = await Promise.all([store.getSettings(), store.resolveProject(window.sessionId, window.workspacePath)]);
    if (project?.id !== window.projectId || !project.workspacePaths.includes(path.resolve(window.workspacePath)) || !permitsEvidence(access,window)) return;
    const job = evidenceJob(window,fact,config);
    if (job && fact.kind === "file") {
      const existing = await store.searchEntries({ query: fact.ref, projectId: window.projectId, limit: 8 });
      if (existing.some(row => row.text === fact.body && row.source.projectEvidence?.digest === fact.digest)) return;
    }
    if (job && await store.enqueueJob(job)) wake();
  }, (window,latest) => store.cancelProjectEvidence(evidenceKey(window), latest));
}
export async function evidenceAllowed(job: MemoryJob, store: MemoryStoreApi, access?: EvidenceAccess): Promise<boolean> {
  const w = job.evidenceWindow, source = job.source, evidence = source.projectEvidence;
  if (!w || !evidence || evidence.kind === "check" || !source.sessionId || !job.projectId || !permitsEvidence(access, { ...w, sessionId: source.sessionId })) return false;
  const project = await store.resolveProject(source.sessionId,w.workspacePath);
  return project?.id === job.projectId && project.workspacePaths.includes(path.resolve(w.workspacePath))
    && (evidence.kind !== "file" || await fileStillCurrent(w.workspacePath,evidence.ref,evidence.digest));
}
/** 旧检查记录停止召回；文件每次召回只读一次，失效条目沿用已有的上下文撤销通知。 */
export function currentEvidenceFilter(root: string | undefined, access?: EvidenceAccess) {
  const hashes = new Map<string, Promise<string | undefined>>();
  let allowed: boolean | undefined;
  return async (entry: MemoryEntry) => {
    const e = entry.source.projectEvidence;
    if (e?.kind === "check") return false;
    if (e?.kind !== "file") return true;
    if (!root || !e.digest || !(allowed ??= !!access?.workspaceAllowed(root))) return false;
    if (!hashes.has(e.ref)) hashes.set(e.ref, currentFileDigest(root, e.ref));
    return await hashes.get(e.ref) === e.digest;
  };
}
