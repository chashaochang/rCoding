import type { AgentContentStore } from "./agent-content-store.js";
import { AntigravityContentArchive } from "./antigravity-content-archive.js";
import type { ApprovalDecision, ApprovalRequest, ApprovalResolveMode } from "./approval.js";
import type { ApprovalStore } from "./approval-store.js";
import { appendAttachmentPrompt } from "./attachment.js";
import type { AntigravityOutput } from "./antigravity-acp-output.js";
import { AntigravityError } from "./antigravity-acp-process.js";
import type { AntigravityRuntimeClient, AntigravityRuntimeEvent } from "./antigravity-runtime-client.js";
import type { ContinueSessionRequest, SessionRuntimeConfigInput } from "./codex-session-manager.js";
import type { InputRequestQuestion } from "./input-request.js";
import type { SessionOutputPayload, SessionPlanUpdatedPayload } from "./protocol.js";
import type { RemoteSession, SessionAttachment } from "./session.js";
import type { SessionStore } from "./session-store.js";
import { prepareWorkspaceDirectory } from "./workspace-directory.js";
import { appendWorkspaceFileReferencePrompt, type WorkspaceFileReference } from "./workspace-file.js";

const interruptedByRestart = "Gateway 已重启，无法确认 Antigravity 上一轮是否完成。";
const permissionExpired = "Antigravity 授权请求已过期或取消。";

interface SessionEvents {
  started(session: RemoteSession): void;
  status(session: RemoteSession): void;
  finished(session: RemoteSession): void;
  input(input: ContinueSessionRequest): void;
  output(output: SessionOutputPayload): void;
  plan(plan: SessionPlanUpdatedPayload): void;
  approval(sessionId: string, approval: ApprovalRequest): void;
  resolved(sessionId: string, approval: ApprovalRequest, decision: ApprovalDecision): void;
  inputRequested?(input: {
    sessionId: string;
    threadId: string;
    turnId: string;
    backendRequestId: string;
    itemId: string;
    questions: InputRequestQuestion[];
    summary: string;
  }): boolean;
  inputExpired?(sessionId: string, backendRequestId: string): void;
  closeInputs?(sessionId: string, resetConnection?: boolean): void;
  hasPendingInput?(sessionId: string): boolean;
}

export function assertAntigravityTurnConfig(input: {
  skillName?: string;
  runtimeConfig?: SessionRuntimeConfigInput;
}): void {
  const runtime = input.runtimeConfig;
  if (input.skillName || runtime?.serviceTier) {
    throw new Error("Antigravity 不支持 Skill 或速度覆盖。");
  }
}

function antigravityApprovalRequestMethod(toolKind?: string): string {
  const normalized = toolKind?.trim().toLowerCase();
  if (normalized && /^[a-z0-9_-]{1,32}$/.test(normalized)) {
    return `antigravity/request_permission:${normalized}`;
  }
  return "antigravity/request_permission";
}

export class AntigravitySessionLifecycle {
  private readonly archive: AntigravityContentArchive;
  /** 在异步目录准备之前同步占用的单飞插话锁，防止并发插话在 I/O 间隙顺序反转。 */
  private readonly steeringSessions = new Set<string>();
  constructor(
    private readonly runtime: AntigravityRuntimeClient,
    private readonly sessions: SessionStore,
    private readonly approvals: ApprovalStore,
    private readonly events: SessionEvents,
    private readonly allowedRoots: string[],
    private readonly flushBinding?: () => Promise<void>,
    contentStore?: AgentContentStore,
  ) {
    this.archive = new AntigravityContentArchive(contentStore);
    runtime.onEvent((event) => this.handleEvent(event));
  }

  async start(session: RemoteSession, checkBinding: () => void, attachments: SessionAttachment[] = []): Promise<RemoteSession> {
    try {
      await this.runtime.startTurn({
        sessionId: session.id, providerConfigId: session.providerConfigId!, cwd: session.workspacePath,
        prompt: appendAttachmentPrompt(session.prompt, attachments), attachments,
        model: session.modelOverride, reasoningEffort: session.reasoningEffort, permissionMode: session.permissionMode,
        onBind: async (turn) => {
          checkBinding();
          // 先持久化原生 ID，再交给 CLI 执行第一条指令。
          this.sessions.saveSession({ ...session, providerSessionId: turn.providerSessionId,
            canResume: true, resumeStatus: "resumable" });
          await this.flushBinding?.();
        },
        onReady: (turn) => {
          checkBinding();
          this.beginTurn({ sessionId: session.id, prompt: session.prompt, attachments }, turn.turnId, true);
        },
      });
      return this.sessions.getSessionById(session.id)!;
    } catch (error) {
      const saved = this.sessions.getSessionById(session.id);
      if (saved?.status === "starting") {
        this.finish(saved, error instanceof AntigravityError && error.code === "cancelled" ? "cancelled" : "failed");
      }
      throw error;
    }
  }

  async continue(session: RemoteSession, input: ContinueSessionRequest, checkBinding: () => void): Promise<RemoteSession | undefined> {
    assertAntigravityTurnConfig(input);
    if (!session.providerSessionId || !session.providerConfigId) throw new AntigravityError("resume");
    const cwd = await prepareWorkspaceDirectory(session.workspacePath, this.allowedRoots);
    if (cwd !== session.workspacePath) throw new AntigravityError("resume");
    const prompt = await appendWorkspaceFileReferencePrompt(
      appendAttachmentPrompt(input.prompt, input.attachments ?? []), cwd, input.workspaceFileRefs ?? [],
    );
    checkBinding();
    this.assertStarting(session.id);
    await this.runtime.startTurn({
      sessionId: session.id, providerConfigId: session.providerConfigId,
      providerSessionId: session.providerSessionId, cwd, prompt,
      attachments: input.attachments ?? [],
      model: input.runtimeConfig?.model?.trim() || session.modelOverride,
      reasoningEffort: input.runtimeConfig?.reasoningEffort === null
        ? undefined
        : input.runtimeConfig?.reasoningEffort?.trim() || session.reasoningEffort,
      permissionMode: input.runtimeConfig?.permissionMode ?? session.permissionMode,
      onReady: (turn) => {
        checkBinding();
        this.beginTurn(input, turn.turnId);
      },
    });
    return this.sessions.getSessionById(session.id);
  }

  /** 运行中插话：取消当前 ACP 轮次并在同一原生会话上无缝发起新轮次。 */
  async steer(
    session: RemoteSession,
    input: {
      prompt: string;
      providerPrompt: string;
      attachments?: SessionAttachment[];
      workspaceFileRefs?: WorkspaceFileReference[];
      clientUserMessageId?: string;
    },
    checkBinding: () => void,
  ): Promise<{ session: RemoteSession | undefined; turnId: string }> {
    if (!session.providerSessionId || !session.providerConfigId) throw new AntigravityError("resume");
    if (this.steeringSessions.has(session.id)) throw new AntigravityError("busy");
    this.steeringSessions.add(session.id);


    let oldTurnCancelled = false;
    let nextTurnId = "";
    try {
      const cwd = await prepareWorkspaceDirectory(session.workspacePath, this.allowedRoots);
      if (cwd !== session.workspacePath) throw new AntigravityError("resume");
      checkBinding();

      await this.runtime.steerTurn({
        sessionId: session.id,
        providerConfigId: session.providerConfigId,
        providerSessionId: session.providerSessionId,
        cwd,
        prompt: input.providerPrompt,
        attachments: input.attachments ?? [],
        model: session.modelOverride,
        reasoningEffort: session.reasoningEffort,
        permissionMode: session.permissionMode,
        onCancelled: () => { oldTurnCancelled = true; },
        onReady: (turn) => {
          checkBinding();
          nextTurnId = turn.turnId;
          const current = this.sessions.getSessionById(session.id);
          if (!current) return;
          const previousTurnId = current.activeTurnId;
          if (previousTurnId) {
            this.turnEvent(current.id, previousTurnId, "turn/completed", "cancelled");
          }
          this.archive.clear(current.id);
          const at = new Date().toISOString();
          const running = this.sessions.saveSession({
            ...current,
            status: "running",
            activeTurnId: turn.turnId,
            finishedAt: undefined,
            lastTurnStartedAt: at,
            lastTurnFinishedAt: undefined,
            lastUpdatedAt: at,
            exitCode: undefined,
            latestPrompt: input.prompt.trim().slice(0, 500) || current.latestPrompt,
          });
          this.events.input({
            sessionId: running.id,
            prompt: input.prompt,
            attachments: input.attachments,
            workspaceFileRefs: input.workspaceFileRefs,
            clientUserMessageId: input.clientUserMessageId,
          });
          this.turnEvent(running.id, turn.turnId, "turn/started", "inProgress");
          this.events.status(running);
        },
      });
      return { session: this.sessions.getSessionById(session.id), turnId: nextTurnId };
    } catch (error) {
      // 旧轮次已被静默取消，若接续轮次未能启动，必须显式收敛会话，避免永久停留在 running。
      if (oldTurnCancelled && !nextTurnId) {
        const latest = this.sessions.getSessionById(session.id);
        if (latest && (latest.status === "running" || latest.status === "waiting-approval")) {
          const cancelled = error instanceof AntigravityError && error.code === "cancelled";
          this.finish(
            latest,
            cancelled ? "cancelled" : "failed",
            cancelled ? undefined : (error instanceof Error ? error.message : "Antigravity 插话启动失败"),
          );
        }
      }
      throw error;
    } finally {
      this.steeringSessions.delete(session.id);

    }
  }

  async interrupt(sessionId: string): Promise<RemoteSession | undefined> {
    await this.runtime.interruptSession(sessionId);
    const session = this.sessions.getSessionById(sessionId);
    if (session?.status === "starting") this.finish(session, "cancelled");
    return this.sessions.getSessionById(sessionId);
  }

  delete(sessionId: string): void {
    this.runtime.deleteSession(sessionId);
    this.archive.clear(sessionId);
  }

  restore(session: RemoteSession): void {
    for (const approval of this.approvals.listApprovalsBySession(session.id)) {
      if (approval.status === "pending") this.expire(session.id, approval, permissionExpired);
    }
    this.events.closeInputs?.(session.id, true);
    if (session.status === "starting" || session.status === "running" || session.status === "waiting-approval") {
      this.finish(session, "failed", interruptedByRestart);
    }
  }

  resolveModelLabel(model?: string): string | undefined {
    const selected = model?.trim();
    if (!selected) return undefined;
    return this.runtime.labelForModel(selected) ?? selected;
  }

  resolveApproval(session: RemoteSession, approval: ApprovalRequest, decision: ApprovalResolveMode, note?: string): ApprovalRequest | undefined {
    if (!approval.permissionMetadata?.allowedDecisions?.includes(decision)) {
      throw new Error("此授权请求不支持所选操作");
    }
    // 必须按用户实际决议透传给 ACP，避免拒绝被误发成允许执行。
    const finalDecision: ApprovalDecision = decision === "rejected" ? "rejected" : "approved";
    // 若 ACP 未提供单一 allow_always，则以 allow_once 放行本次，并由 Gateway 工作区规则自动放行后续同类请求。
    const resolvedPermission = typeof approval.backendRequestId === "string" && approval.turnId === session.activeTurnId
      && (decision === "always"
        ? (this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, "approved", true)
          || this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, "approved", false))
        : this.runtime.resolvePermission(session.id, session.activeTurnId, approval.backendRequestId, finalDecision, false));
    if (!resolvedPermission) {
      this.expire(session.id, approval, permissionExpired);
      this.resumeAfterApproval(session.id);
      throw new Error(permissionExpired);
    }
    if (decision === "always") {
      this.approvals.createRule({
        workspacePath: session.workspacePath,
        requestMethod: approval.requestMethod,
        command: approval.command,
      });
    }
    const resolved = this.approvals.resolveApproval(
      approval.id,
      finalDecision,
      decision === "always" ? "always-approved-for-workspace" : note,
    );
    if (resolved) this.events.resolved(session.id, resolved, finalDecision);
    this.resumeAfterApproval(session.id);
    return resolved;
  }

  private assertStarting(id: string): RemoteSession {
    const session = this.sessions.getSessionById(id);
    if (session?.status !== "starting") throw new AntigravityError("cancelled");
    return session;
  }

  private beginTurn(input: ContinueSessionRequest, turnId: string, isNew = false): void {
    const session = this.assertStarting(input.sessionId);
    const at = new Date().toISOString();
    const running = this.sessions.saveSession({
      ...session, status: "running", activeTurnId: turnId, finishedAt: undefined,
      lastTurnStartedAt: at, lastTurnFinishedAt: undefined, lastUpdatedAt: at, exitCode: undefined,
      latestPrompt: input.prompt.trim().slice(0, 500) || undefined,
      ...(input.runtimeConfig?.model?.trim()
        ? {
          modelOverride: input.runtimeConfig.model.trim(),
          modelLabel: this.resolveModelLabel(input.runtimeConfig.model),
        }
        : {}),
      ...(input.runtimeConfig?.reasoningEffort !== undefined
        ? { reasoningEffort: input.runtimeConfig.reasoningEffort || undefined }
        : {}),
      ...(input.runtimeConfig?.permissionMode
        ? { permissionMode: input.runtimeConfig.permissionMode }
        : {}),
    });
    if (isNew) this.events.started(running);
    this.events.input(input);
    this.turnEvent(running.id, turnId, "turn/started", "inProgress");
    this.events.status(running);
  }

  private handleEvent(event: AntigravityRuntimeEvent): void {
    const session = this.sessions.getSessionById(event.sessionId);
    if (session?.provider !== "antigravity" || session.activeTurnId !== event.turnId
      || session.providerSessionId !== event.providerSessionId) return;
    switch (event.type) {
      case "model": {
        const updated = this.sessions.updateSession(session.id, (current) => ({
          ...current, modelOverride: event.model, modelLabel: event.model, lastUpdatedAt: new Date().toISOString(),
        }));
        if (updated) this.events.status(updated);
        break;
      }
      case "output":
        this.emitOutput(session.id, event.turnId, event.output);
        break;
      case "approval": {
        // 按工具大类区分规则范围，避免一次读/改“总是允许”放行整个工作区的高危命令执行。
        const requestMethod = antigravityApprovalRequestMethod(event.toolKind);
        const approval = this.approvals.createApproval({
          sessionId: session.id, turnId: event.turnId, threadId: event.providerSessionId,
          backendRequestId: event.requestId, itemId: event.requestId, requestMethod,
          summary: event.summary, command: event.command, cwd: session.workspacePath,
          reason: "Antigravity 请求执行此操作", source: "event",
          // 只要本次请求允许批准，就开放“以后允许同类请求”，由 Gateway 持久化工作区规则承接自动放行。
          permissionMetadata: { allowedDecisions: [
            ...(event.canApprove ? ["approved" as const] : []),
            ...(event.canApprove || event.canAlwaysApprove ? ["always" as const] : []),
            "rejected" as const,
          ] },
        });
        const matchedRule = this.approvals.findMatchingRule({
          workspacePath: session.workspacePath,
          requestMethod,
          command: event.command,
        });
        if (matchedRule && (event.canApprove || event.canAlwaysApprove) && this.runtime.resolvePermission(
          session.id, event.turnId, event.requestId, "approved", !event.canApprove && event.canAlwaysApprove,
        )) {
          const autoApproved = this.approvals.resolveApproval(
            approval.id, "approved", "auto-approved-for-workspace",
          );
          if (autoApproved) this.events.resolved(session.id, autoApproved, "approved");
          this.resumeAfterApproval(session.id);
          break;
        }
        if (session.status !== "waiting-approval") {
          const waiting = this.sessions.saveSession({ ...session, status: "waiting-approval", lastUpdatedAt: new Date().toISOString() });
          this.events.status(waiting);
        }
        this.events.approval(session.id, approval);
        break;
      }
      case "approval-expired": {
        const approval = this.approvals.listApprovalsBySession(session.id).find((approval) =>
          approval.status === "pending" && approval.backendRequestId === event.requestId);
        if (approval) this.expire(session.id, approval, permissionExpired);
        this.resumeAfterApproval(session.id);
        break;
      }
      case "input-requested": {
        const accepted = this.events.inputRequested?.({
          sessionId: session.id,
          threadId: event.providerSessionId,
          turnId: event.turnId,
          backendRequestId: event.requestId,
          itemId: event.toolCallId ?? event.requestId,
          questions: event.questions,
          summary: event.summary,
        }) ?? false;
        if (!accepted) {
          this.runtime.resolveElicitation(session.id, event.turnId, event.requestId, {}, [], true);
          break;
        }
        if (session.status !== "waiting-approval") {
          const waiting = this.sessions.saveSession({ ...session, status: "waiting-approval", lastUpdatedAt: new Date().toISOString() });
          this.events.status(waiting);
        }
        break;
      }
      case "input-expired": {
        this.events.inputExpired?.(session.id, event.requestId);
        this.resumeAfterApproval(session.id);
        break;
      }
      case "finished":
        this.finish(session, event.status, event.error);
        break;
    }
  }

  private emitOutput(sessionId: string, turnId: string, output: AntigravityOutput): void {
    if (output.eventType === "turn/plan/updated") {
      this.events.plan({ sessionId, threadId: this.sessions.getSessionById(sessionId)?.providerSessionId ?? "", turnId,
        explanation: typeof output.jsonPayload.explanation === "string" ? output.jsonPayload.explanation : null,
        steps: output.jsonPayload.plan as SessionPlanUpdatedPayload["steps"] });
      return;
    }
    const preview = this.archive.project(sessionId, turnId, output);
    this.events.output({ sessionId, stream: "event", ...preview });
  }

  private expire(sessionId: string, approval: ApprovalRequest, reason: string): void {
    const expired = this.approvals.resolveApproval(approval.id, "rejected", reason);
    if (expired) this.events.resolved(sessionId, expired, "rejected");
  }

  private resumeAfterApproval(sessionId: string): void {
    const session = this.sessions.getSessionById(sessionId);
    if (
      session?.status !== "waiting-approval"
      || this.approvals.getPendingApprovalBySession(sessionId)
      || this.events.hasPendingInput?.(sessionId)
    ) {
      return;
    }
    this.events.status(this.sessions.saveSession({ ...session, status: "running", lastUpdatedAt: new Date().toISOString() }));
  }

  private finish(session: RemoteSession, status: "completed" | "failed" | "cancelled", error?: string): void {
    this.archive.clear(session.id);
    const at = new Date().toISOString();
    const canResume = Boolean(session.providerSessionId && session.providerConfigId);
    const finished = this.sessions.saveSession({
      ...session, status, activeTurnId: undefined, canResume, resumeStatus: canResume ? "resumable" : "history-only",
      ...(session.activeTurnId ? { lastCompletedTurnId: session.activeTurnId, lastTurnFinishedAt: at } : {}),
      lastUpdatedAt: at, finishedAt: at,
    });
    this.events.closeInputs?.(session.id, false);
    if (error) this.events.output({ sessionId: session.id, stream: "stderr", eventType: "error/antigravity", chunk: error });
    if (session.activeTurnId) this.turnEvent(session.id, session.activeTurnId, "turn/completed", status);
    this.events.status(finished);
    this.events.finished(finished);
  }

  private turnEvent(sessionId: string, turnId: string, eventType: string, status: string): void {
    this.events.output({
      sessionId, stream: "event", eventType, chunk: "",
      jsonPayload: { sourceProvider: "antigravity", turnId, turn: { id: turnId, status } },
    });
  }
}
