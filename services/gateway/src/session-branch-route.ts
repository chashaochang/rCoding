import type { IncomingMessage, ServerResponse } from "node:http";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";
import { SessionBranchError, type BranchSessionRequest } from "./session-branch.js";
import type { RemoteSession } from "./session.js";

export async function handleSessionBranchRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: string,
  deps: {
    branch: (input: BranchSessionRequest) => Promise<RemoteSession | undefined>;
    flush: () => Promise<void>;
    writeJson: (res: ServerResponse, status: number, value: unknown) => void;
  },
): Promise<boolean> {
  const match = /^\/sessions\/([^/]+)\/branch$/.exec(url);
  if (!match || req.method !== "POST") return false;
  try {
    const raw = await readJsonBody(req, 4096);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new SessionBranchError("invalid_branch_request", "分支请求格式不正确", 400);
    }
    const body = raw as Record<string, unknown>;
    if (typeof body.requestId !== "string"
      || (body.lastTurnId !== undefined && typeof body.lastTurnId !== "string")
      || (body.targetProviderConfigId !== undefined && (typeof body.targetProviderConfigId !== "string"
        || !/^[a-zA-Z0-9_-]{1,128}$/.test(body.targetProviderConfigId)))
      || (body.model !== undefined && (!body.targetProviderConfigId || typeof body.model !== "string"
        || !body.model.trim() || body.model.length > 256 || /[\x00-\x1f\x7f]/.test(body.model)))
      || (body.useExcerpt !== undefined && (!body.targetProviderConfigId || typeof body.useExcerpt !== "boolean"))
      || Object.keys(body).some((key) => !["requestId", "lastTurnId", "targetProviderConfigId", "model", "useExcerpt"].includes(key))) {
      throw new SessionBranchError("invalid_branch_request", "分支请求格式不正确", 400);
    }
    const session = await deps.branch({
      sessionId: decodeURIComponent(match[1]!), requestId: body.requestId,
      lastTurnId: body.lastTurnId as string | undefined,
      ...(typeof body.targetProviderConfigId === "string" ? { targetProviderConfigId: body.targetProviderConfigId } : {}),
      ...(typeof body.model === "string" ? { model: body.model.trim() } : {}),
      ...(body.useExcerpt === true ? { useExcerpt: true } : {}),
    });
    if (!session) throw new SessionBranchError("session_not_found", "原会话不存在", 404);
    await deps.flush();
    deps.writeJson(res, 201, { session });
  } catch (error) {
    if (error instanceof JsonBodyReadError) {
      deps.writeJson(res, error.code === "request_body_too_large" ? 413 : 400, {
        error: error.code, message: "分支请求格式不正确",
      });
    } else if (error instanceof SessionBranchError) {
      deps.writeJson(res, error.status, { error: error.code, message: error.message,
        ...(error.lastTurnId ? { lastTurnId: error.lastTurnId } : {}) });
    } else if (error instanceof Error && error.name === "SessionActionUnavailableError") {
      deps.writeJson(res, 409, { error: "branch_unavailable", message: error.message });
    } else {
      deps.writeJson(res, 502, { error: "branch_failed", message: "未能完整继承上下文，请稍后重试" });
    }
  }
  return true;
}
