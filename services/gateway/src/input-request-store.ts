import { createHash, randomUUID } from "node:crypto";
import type { InputRequest, InputRequestQuestion } from "./input-request.js";

export interface CreateInputRequestInput {
  sessionId: string;
  threadId: string;
  turnId: string;
  itemId: string;
  ownerThreadId?: string;
  ownerTurnId?: string;
  backendRequestId?: string | number;
  transport?: InputRequest["transport"];
  isBlocking?: boolean;
  summary: string;
  questions: InputRequestQuestion[];
  createdAt?: string;
  status?: InputRequest["status"];
}
function nativeKey(input: CreateInputRequestInput): string {
  return JSON.stringify([input.sessionId, input.threadId, input.transport ?? "server-request",
    input.transport === "async-message" ? input.itemId : input.backendRequestId]);
}
export class InputRequestStore {
  private readonly requests = new Map<string, InputRequest>();
  private readonly sessions = new Map<string, Map<string, InputRequest>>();
  private readonly nativeIds = new Map<string, string>();
  constructor(seedRequests: InputRequest[] = [],
    private readonly onSessionChange?: (sessionId: string, requests: InputRequest[]) => void) {
    for (const request of seedRequests) {
      // 重启不能重新发送未确认的提交；RPC 临时请求 ID 也不能跨连接复用。
      this.put({ ...request, transport: request.transport ?? "server-request",
        isBlocking: request.isBlocking ?? request.transport !== "async-message",
        ...(request.status === "sending" ? { status: "uncertain" as const } : {}),
        ...(request.status === "pending" && request.transport !== "async-message"
          ? { status: "expired" as const, closedReason: "connection-lost" } : {}) });
    }
  }
  listBySession(sessionId: string): InputRequest[] {
    return Array.from(this.sessions.get(sessionId)?.values() ?? []);
  }
  getById(id: string): InputRequest | undefined { return this.requests.get(id); }
  findAsync(sessionId: string, threadId: string, itemId: string): InputRequest | undefined {
    return this.requests.get(this.nativeIds.get(JSON.stringify([sessionId, threadId, "async-message", itemId])) ?? "");
  }
  getPendingBySession(sessionId: string): InputRequest | undefined {
    return this.listBySession(sessionId).find((r) => r.status === "pending");
  }
  create(input: CreateInputRequestInput): InputRequest {
    const key = nativeKey(input);
    const existing = this.requests.get(this.nativeIds.get(key) ?? "");
    if (existing) return existing;
    const request: InputRequest = { ...input,
      id: input.transport === "async-message" ? "question-" + createHash("sha256").update(key).digest("hex").slice(0, 32) : randomUUID(),
      transport: input.transport ?? "server-request",
      isBlocking: input.isBlocking ?? input.transport !== "async-message",
      revision: 0, status: input.status ?? "pending", createdAt: input.createdAt ?? new Date().toISOString() };
    this.put(request);
    this.notifySessionChange(input.sessionId);
    return request;
  }
  update(id: string, patch: Partial<InputRequest>): InputRequest | undefined {
    const existing = this.requests.get(id);
    if (!existing) return;
    const updated = { ...existing, ...patch, revision: (existing.revision ?? 0) + 1, id: existing.id, sessionId: existing.sessionId };
    this.put(updated);
    this.notifySessionChange(updated.sessionId);
    return updated;
  }
  resolve(id: string, answers: Record<string, string[]>): InputRequest | undefined {
    return this.update(id, { status: "submitted", answers, resolvedAt: new Date().toISOString() });
  }
  deleteBySession(sessionId: string): void {
    for (const request of this.sessions.get(sessionId)?.values() ?? []) {
      this.requests.delete(request.id);
      this.nativeIds.delete(nativeKey(request));
    }
    this.sessions.delete(sessionId);
    this.notifySessionChange(sessionId);
  }
  private put(request: InputRequest): void {
    const previous = this.requests.get(request.id);
    if (previous && nativeKey(previous) !== nativeKey(request)) this.nativeIds.delete(nativeKey(previous));
    this.requests.set(request.id, request);
    let session = this.sessions.get(request.sessionId);
    if (!session) this.sessions.set(request.sessionId, session = new Map());
    session.set(request.id, request);
    this.nativeIds.set(nativeKey(request), request.id);
  }
  private notifySessionChange(sessionId: string): void {
    this.onSessionChange?.(sessionId, this.listBySession(sessionId));
  }
}
