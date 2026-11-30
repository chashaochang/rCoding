import { readProposal, resolveChoice, submittedChoices, refuseCapture, withdrawChoice } from "./project-memory-choice.js";
import { commandObservation } from "./project-memory-command.js";
import { selectedFiles, fileRule } from "./project-memory-files.js";
import { verifiedCommit } from "./project-memory-git.js";
import type { MemorySettings, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import type { ServerMessage } from "./protocol.js";
import type { EvidenceWindow, ProjectFact } from "./project-memory-curation.js";

const HORIZON = 24 * 60 * 60 * 1000;
type Slot = { window: EvidenceWindow; since: number; proposal?: { id: string; value: ReturnType<typeof readProposal> };
  files: Set<string>; commits: number; answers: Set<string>; accepted: boolean };
export interface EvidenceContext {
  id: string; providerConfigId?: string; providerSessionId?: string; workspacePath: string;
  memoryMode?: string; scheduleId?: string; scheduleRunId?: string;
}
export interface EvidenceAccess {
  session(id: string): EvidenceContext | undefined;
  workspaceAllowed(path: string): boolean;
}
function sameSession(access: EvidenceAccess | undefined, w: { sessionId: string; providerId: string; workspacePath: string }) {
  const s = access?.session(w.sessionId);
  return !!s && s.id === w.sessionId && s.memoryMode !== "disabled" && !s.scheduleId && !s.scheduleRunId
    && (s.providerConfigId ?? "default") === w.providerId && s.workspacePath === w.workspacePath && !!w.workspacePath;
}
export function permitsEvidence(access: EvidenceAccess | undefined, w: { sessionId: string; providerId: string; workspacePath: string }) {
  return sameSession(access,w) && !!access?.workspaceAllowed(w.workspacePath);
}
export class ProjectMemoryRuntime {
  private readonly slots = new Map<string, Slot>();
  private pending = Promise.resolve();
  private depth = 0;
  constructor(private readonly access: EvidenceAccess,
    private readonly save: (w: EvidenceWindow, fact: ProjectFact) => Promise<void>,
    private readonly cancel: (w: EvidenceWindow, latest: boolean) => Promise<void>,
    private readonly now: () => number = Date.now,
    private readonly readRule: (root: string, file: string, topic: string, at: string) => ReturnType<typeof fileRule> = fileRule) {}
  clear() { this.slots.clear(); }
  forgetSession(id: string) { this.slots.delete(id); }
  async idle() {
    let last: Promise<void>;
    do { last = this.pending; await last; } while (this.pending !== last);
  }
  private background(run: () => Promise<void>) {
    if (this.depth >= 64) return false;
    this.depth++;
    this.pending = this.pending.then(run).catch(() => { console.warn("[gateway-memory] project_evidence_failed"); }).finally(() => { this.depth--; });
    return true;
  }
  acknowledge(context: MemoryTurnContext, prepared: PreparedMemory, settings: MemorySettings): boolean {
    const id = context.sessionId, previous = this.slots.get(id), now = this.now();
    if (!context.turnId || !context.workspacePath || !prepared.available || !prepared.projectId || context.memoryDisabled || context.learningDisabled
      || /gateway_memory_reference|以下是从本机 Codex CLI \/ IDE 历史导入/u.test(context.prompt)
      || settings.mode !== "automatic" || settings.revision !== prepared.policyRevision) { this.forgetSession(id); return false; }
    const window: EvidenceWindow = { sessionId: id, providerId: context.providerId, turnId: context.turnId, sourceId: context.sourceId,
      workspacePath: context.workspacePath, projectId: prepared.projectId, revision: settings.revision };
    if (!permitsEvidence(this.access,window)) { this.forgetSession(id); return false; }
    if (refuseCapture(context.prompt) || withdrawChoice(context.prompt)) {
      this.forgetSession(id);
      // 撤销按事件顺序排在先前写入之后；不能因普通工作队列已满而丢掉拒记。
      this.pending = this.pending.then(() => this.cancel(window,withdrawChoice(context.prompt))).catch(() => { console.warn("[gateway-memory] project_cancel_failed"); });
      return withdrawChoice(context.prompt);
    }
    if (previous?.window.sourceId === window.sourceId) return previous.accepted;
    if (this.slots.size >= 128 && !previous) this.slots.delete(this.slots.keys().next().value!);
    const slot: Slot = { window, since: now, files: new Set(), commits: 0, answers: new Set(), accepted: false };
    this.slots.delete(id); this.slots.set(id, slot);
    const prior = previous?.window;
    if (prior && previous.proposal && prior.revision === window.revision && prior.providerId === window.providerId && prior.workspacePath === window.workspacePath
      && prior.projectId === window.projectId && now - previous.since < HORIZON) {
      const selected = resolveChoice(previous.proposal.value, context.prompt), ref = previous.proposal.id;
      if (selected) {
        slot.accepted = this.submit(slot, { kind: "choice", id: window.sourceId, at: new Date(now).toISOString(), ref,
          body: selected, excerpt: context.prompt.trim() });
        return slot.accepted;
      }
    }
    for (const p of selectedFiles(context.prompt)) this.inspectFile(slot, p, context.prompt, new Date(now).toISOString());
    return false;
  }
  private inspectFile(slot: Slot, p: string, topic: string, at: string) {
    if (slot.files.size >= 2 || slot.files.has(p)) return;
    slot.files.add(p);
    this.background(async () => {
      if (!permitsEvidence(this.access,slot.window)) return;
      const rule = await this.readRule(slot.window.workspacePath, p, topic, at);
      if (rule) await this.save(slot.window, { kind: "file", id: `${p}:${rule.digest}:${rule.excerpt}`, at, ...rule });
    });
  }
  private submit(slot: Slot, fact: ProjectFact) {
    return this.background(async () => { if (permitsEvidence(this.access,slot.window)) await this.save(slot.window,fact); });
  }
  observe(event: ServerMessage) {
    if (event.type !== "input-resolved" && (event.type !== "session-output" || event.payload.eventType !== "item/completed")) return;
    const sessionId = event.sessionId, slot = sessionId ? this.slots.get(sessionId) : undefined;
    if (!slot || event.payload.sessionId !== sessionId) return;
    const at = Date.parse(event.timestamp), now = this.now();
    // 事件热路径只看会话元数据；真正读取仓库、入队或发模型请求前再复核工作目录。
    if (!Number.isFinite(at) || at < slot.since - 2000 || at > now + 2000 || now - slot.since >= HORIZON || !sameSession(this.access,slot.window)) return;
    const session = this.access.session(slot.window.sessionId)!;
    if (event.type === "input-resolved") {
      const r = event.payload.request;
      if (r.sessionId !== sessionId || r.turnId !== slot.window.turnId || (session.providerSessionId && r.threadId !== session.providerSessionId)
        || r.ownerThreadId && r.ownerThreadId !== r.threadId) return;
      for (const c of submittedChoices(r)) {
        const ref = `${r.id}:${c.questionId}`;
        if (slot.answers.size >= 8 || slot.answers.has(ref)) continue;
        slot.answers.add(ref); this.submit(slot,{ kind: "choice", id: ref, ref, body: c.selected, excerpt: c.answer, at: event.timestamp });
      }
      slot.proposal = undefined;
      return;
    }
    const data = event.payload.jsonPayload, item = data?.item as Record<string, unknown> | undefined;
    if (!item || data?.turnId !== slot.window.turnId || session.providerSessionId && data.threadId !== session.providerSessionId
      || typeof item.id !== "string" || !item.id.length || item.id.length > 180) return;
    if (item.type === "agentMessage" && ["commentary", "final_answer", null, undefined].includes(item.phase as string | undefined)
      && typeof item.text === "string" && (item.text.length > 8000 || item.text.trim())) {
      // 空 final 不能覆盖已展示的提案；非空且不是方案的回复则终止原指代。
      slot.proposal = { id: item.id, value: readProposal(item.text) }; return;
    }
    const observation = commandObservation(item);
    if (!observation) return;
    if (slot.commits < 3) {
      slot.commits++;
      this.background(async () => {
        if (!permitsEvidence(this.access,slot.window)) return;
        const git = await verifiedCommit(slot.window.workspacePath, observation.oid);
        if (!git) return;
        await this.save(slot.window,{ kind: "git", id: git.oid, ref: git.oid, at: event.timestamp, body: git.body, excerpt: git.excerpt });
        for (const file of git.files.flatMap(selectedFiles)) this.inspectFile(slot, file, "", event.timestamp);
      });
    }
  }
}
