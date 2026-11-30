import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import readline from "node:readline";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { ProjectMemoryRuntime, type EvidenceContext } from "../src/project-memory-runtime.js";
import { extractFileRule, selectedFiles } from "../src/project-memory-files.js";
import { redactMemorySecrets } from "../src/gateway-memory-validation.js";
import type { ProjectFact, EvidenceWindow } from "../src/project-memory-curation.js";
import type { MemorySettings } from "../src/gateway-memory-types.js";
const exec = promisify(execFile);
export type Turn = { sessionId: string; at: string; text: string };
export type Batch = { sessionId: string; projectId: string; turns: Turn[] };
export type Material = { fact: ProjectFact; w: EvidenceWindow };
export function privateText(s: string) {
  return redactMemorySecrets(s).replace(/https?:\/\/[^\s，。)）]+|\b(?:\d{1,3}\.){3}\d{1,3}\b|(?:\/(?:data|home|Users|opt)\/)[^\s，。`]+/gu,"[已省略位置]");
}
// 回放只能看当时 HEAD 历史中已有的版本，不能用今天的 AGENTS.md 倒推数日前的项目规则。
async function historicalRule(root: string, p: string, topic: string, at: string) {
  if (!selectedFiles(p).includes(p)) return;
  const read = async (args: string[]) => (await exec("git", ["--no-replace-objects", "-C", root, ...args], { timeout: 2000, maxBuffer: 65536, encoding: "utf8" })).stdout;
  try {
    const commit = (await read(["rev-list", "-1", `--before=${at}`, "HEAD"])).trim();
    if (!/^[a-f0-9]{40,64}$/u.test(commit)) return;
    const spec = `${commit}:${p}`, size = Number((await read(["cat-file","-s",spec])).trim());
    if (size < 1 || size > 65536) return;
    const text = await read(["cat-file","blob",spec]);
    return extractFileRule(p,topic,{ text,digest: createHash("sha256").update(text).digest("hex") });
  } catch { return; }
}
export async function collectMaterials(root: string, batch: Batch, rawSession: EvidenceContext, settings: MemorySettings) {
  const dir = path.join(root,"services/gateway/data/events",batch.sessionId);
  const session = { ...rawSession, memoryMode: "enabled" }; // 仅此一次指定的离线回放，不更新真实会话。
  const results: Material[] = [];
  let now = 0;
  const runtime = new ProjectMemoryRuntime({ session: id => id === session.id ? session : undefined, workspaceAllowed: p => p === root },
    async (w,fact) => { results.push({w,fact}); }, async () => {}, () => now, historicalRule);
  const turns = new Map(batch.turns.map(t => [t.at,t]));
  let waiting: Turn | undefined = batch.turns[0], started = false;
  // 初始消息可能只存在会话元数据；其余轮必须匹配真实用户事件。未纳入样本的轮切断方案指代。
  const files = (await fs.readdir(dir)).filter(f => /^\d{12}\.jsonl$/u.test(f)).sort();
  for (const f of files) {
    const lines = readline.createInterface({input:createReadStream(path.join(dir,f)),crlfDelay:Infinity});
    for await (const line of lines) {
      if (!/session-status|session-user-input|turn\/started|item\/completed|input-resolved/u.test(line)) continue;
      const ev = JSON.parse(line).message;
      if (!ev || ev.sessionId !== session.id) continue;
      now = Date.parse(ev.timestamp);
      if (ev.type === "session-user-input") {
        waiting = turns.get(ev.timestamp); started = false;
        if (!waiting) runtime.forgetSession(session.id);
        continue;
      }
      const data = ev.payload.jsonPayload;
      const state = ev.type === "session-status" && ev.payload.session?.id === session.id ? ev.payload.session : undefined;
      if (state) {
        session.providerSessionId = state.providerSessionId; session.providerConfigId = state.providerConfigId;
      }
      // 原生 turn/started 可先于用户历史落盘；同轮状态中完全一致的 latestPrompt 与 activeTurnId 也是 Gateway 的已送达记录。
      const turnId = (waiting && state?.latestPrompt?.trim() === waiting.text && state.activeTurnId)
        || (ev.type === "session-output" && ev.payload.eventType === "turn/started" && data?.turn?.id);
      if (waiting && !started && now >= Date.parse(waiting.at) && now-Date.parse(waiting.at)<60_000 && turnId) {
        runtime.acknowledge({ sessionId:session.id,sourceId:`${session.id}:${waiting.at}`,turnId,runtime:"codex",
          providerId:session.providerConfigId ?? "default", workspacePath:root,prompt:privateText(waiting.text) },
          { available:true, referenceText:"",entries:[],estimatedTokens:0,projectId:batch.projectId,policyRevision:settings.revision },settings);
        started = true;
      }
      if (started) runtime.observe(ev);
    }
    await runtime.idle();
  }
  await runtime.idle();
  // 每来源每会话最多八项，不按结果筛选：失败的检查和随后成功的复测都可进入对照。
  const chosen: Material[] = [];
  for (const kind of ["choice","check","git","file"]) {
    const found = results.filter(x => x.fact.kind === kind).sort((a,b) => a.fact.at.localeCompare(b.fact.at));
    chosen.push(...found.slice(0,8));
  }
  return { chosen, counts: Object.fromEntries(["choice","check","git","file"].map(k => [k, results.filter(x=>x.fact.kind===k).length])) };
}
