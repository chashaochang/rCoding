import { createHash } from "node:crypto";
import type { RemoteSession } from "./session.js";

export interface BranchSessionRequest {
  sessionId: string;
  requestId: string;
  lastTurnId?: string;
  targetProviderConfigId?: string;
  model?: string;
  useExcerpt?: boolean;
}

export function branchTargetKey(input: BranchSessionRequest): string | undefined {
  return input.targetProviderConfigId
    ? JSON.stringify([input.targetProviderConfigId, input.model ?? "", input.useExcerpt === true]) : undefined;
}

export class SessionBranchError extends Error {
  constructor(readonly code: string, message: string, readonly status = 409, readonly lastTurnId?: string) {
    super(message);
    this.name = "SessionBranchError";
  }
}

/** 请求标识决定会话 ID，成功响应丢失或网关重启后仍能安全重试。 */
export class SessionBranchCoordinator {
  private readonly pending = new Map<string, { source: string; turn?: string; target?: string; task: Promise<RemoteSession> }>();

  async run(
    input: BranchSessionRequest,
    getSession: (id: string) => RemoteSession | undefined,
    create: (id: string) => Promise<RemoteSession>,
  ): Promise<RemoteSession> {
    if (!/^[A-Za-z0-9_-]{16,100}$/.test(input.requestId)
      || (input.lastTurnId !== undefined && !/^[A-Za-z0-9_-]{1,128}$/.test(input.lastTurnId))) {
      throw new SessionBranchError("invalid_branch_request", "分支请求标识或历史位置无效", 400);
    }
    const digest = createHash("sha256").update(`rcoding-branch:${input.sessionId}:${input.requestId}`).digest("hex");
    const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
    const existing = getSession(id);
    const target = branchTargetKey(input);
    if (existing) {
      if (existing.forkedFromSessionId !== input.sessionId || existing.branchRequestedTurnId !== input.lastTurnId
        || existing.branchTargetKey !== target) {
        throw new SessionBranchError("branch_request_conflict", "这次分支请求的历史位置已改变，请重新发起");
      }
      return existing;
    }
    const pending = this.pending.get(id);
    if (pending) {
      if (pending.turn !== input.lastTurnId || pending.target !== target) {
        throw new SessionBranchError("branch_request_conflict", "这次分支请求的历史位置已改变，请重新发起");
      }
      return pending.task;
    }
    // 不排无限队列，最多两条历史复制；同一来源同时只处理一个分支请求。
    if (this.pending.size >= 2 || [...this.pending.values()].some((item) => item.source === input.sessionId)) {
      throw new SessionBranchError("branch_busy", "正在创建分支，请稍后重试", 429);
    }
    const task = Promise.resolve().then(() => create(id));
    this.pending.set(id, { source: input.sessionId, turn: input.lastTurnId, target, task });
    try {
      return await task;
    } finally {
      this.pending.delete(id);
    }
  }
}
