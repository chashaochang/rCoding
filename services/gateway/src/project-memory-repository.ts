import type { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import type { MemoryCandidate, MemoryJob } from "./gateway-memory-types.js";
import { evidenceCandidates } from "./project-memory-curation.js";

export function indexProjectEvidence(db: DatabaseSync) {
  db.exec(`CREATE INDEX IF NOT EXISTS project_choice_window ON jobs(json_extract(json,'$.evidenceWindow.key'),created_at DESC)
      WHERE json_extract(json,'$.source.projectEvidence.kind')='choice';
    CREATE INDEX IF NOT EXISTS project_entry_source ON entries(json_extract(json,'$.source.eventId'))
      WHERE json_extract(json,'$.source.projectEvidence.kind')='choice';
    CREATE INDEX IF NOT EXISTS project_file_rule ON entries(project_id,json_extract(json,'$.source.projectEvidence.ref'))
      WHERE json_extract(json,'$.source.projectEvidence.kind')='file'`);
}
export function checkedProjectCandidate(db: DatabaseSync, job: MemoryJob, candidate: MemoryCandidate): MemoryCandidate | undefined {
  if (!job.evidenceWindow) return candidate.entry.source.projectEvidence ? undefined : candidate;
  // 写事务再次由原始任务构造正文，禁止伪造来源、scope、验证日期或指定更新对象。
  const expected = evidenceCandidates('{"keep":true}',job)[0];
  if (!expected || !isDeepStrictEqual(expected,candidate)) return;
  const e = candidate.entry.source.projectEvidence!;
  if (e.kind === "file") {
    const old = db.prepare(`SELECT id,version,json_extract(json,'$.source.projectEvidence.digest') AS digest FROM entries
      WHERE json_extract(json,'$.source.projectEvidence.kind')='file' AND project_id=?
      AND json_extract(json,'$.source.projectEvidence.ref')=? AND json_extract(json,'$.text')=? LIMIT 1`).get(job.projectId,e.ref,candidate.entry.text);
    // 文件变了但同一条规则仍在：刷新指纹，否则普通正文去重会让有效规则永久变为过期。
    if (old) return old.digest === e.digest ? undefined : { ...candidate,targetId:String(old.id),expectedVersion:Number(old.version) };
  }
  return candidate;
}
export function cancelEvidence(db: DatabaseSync, key: string, latest: boolean, forget: (id: string, version: number) => void) {
  if (!/^[a-f0-9]{64}$/u.test(key)) throw new Error("memory_job_invalid");
  const rows = latest ? db.prepare(`SELECT json FROM jobs WHERE json_extract(json,'$.source.projectEvidence.kind')='choice'
    AND json_extract(json,'$.evidenceWindow.key')=? ORDER BY created_at DESC,rowid DESC LIMIT 1`).all(key)
    : db.prepare("SELECT json FROM jobs WHERE state IN ('pending','running','paused') LIMIT 200").all();
  for (const row of rows) {
    const job: MemoryJob = JSON.parse(row.json as string);
    if (job.evidenceWindow?.key !== key || !job.source.projectEvidence) continue;
    if (latest) {
      const entry = db.prepare(`SELECT id,version FROM entries WHERE json_extract(json,'$.source.projectEvidence.kind')='choice'
        AND json_extract(json,'$.source.eventId')=?`).get(job.source.eventId);
      // 复用正常遗忘事务，同时清理正式记录、全文索引和来源任务。
      if (entry) { forget(String(entry.id), Number(entry.version)); continue; }
    }
    job.text = ""; job.source.excerpt = "";
    if (job.state === "pending" || job.state === "paused") {
      job.state = "discarded"; job.errorCode = "memory_capture_cancelled"; job.finishedAt = new Date().toISOString();
    }
    db.prepare("UPDATE jobs SET state=?,json=? WHERE id=?").run(job.state, JSON.stringify(job), job.id);
  }
}
