import { JsonBodyReadError } from "./http-json-body.js";
import type { TurnFileUndoService } from "./turn-file-undo-service.js";
import { TurnFileUndoError, type UndoAction } from "./turn-file-undo-types.js";

interface UndoRouteInput {
  method: string; pathname: string; authorized: boolean; readBody: () => Promise<unknown>;
}
export async function handleTurnFileUndoRoute(
  input: UndoRouteInput, service: Pick<TurnFileUndoService, "preview" | "execute">,
): Promise<{ statusCode: number; body: unknown } | undefined> {
  const match = input.pathname.match(/^\/sessions\/([^/]+)\/turns\/([^/]+)\/file-undo$/);
  if (!match) return undefined;
  if (!input.authorized) return { statusCode: 401, body: { error: "unauthorized", message: "缺少有效认证信息" } };
  if (!["GET", "POST"].includes(input.method)) return { statusCode: 405, body: { error: "method_not_allowed" } };
  try {
    let sessionId: string, turnId: string;
    try { sessionId = decodeURIComponent(match[1]); turnId = decodeURIComponent(match[2]); }
    catch { throw new TurnFileUndoError("invalid_request", 400); }
    if (![sessionId, turnId].every((id) => /^[A-Za-z\d_-]{1,128}$/.test(id))) throw new TurnFileUndoError("invalid_request", 400);
    if (input.method === "GET") return { statusCode: 200, body: await service.preview(sessionId, turnId) };
    const body = await input.readBody();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new TurnFileUndoError("invalid_request", 400);
    const { action, token, requestId } = body as Record<string, unknown>;
    if (Object.keys(body).some((key) => !["action", "token", "requestId"].includes(key))
      || typeof action !== "string" || !["undo", "redo", "recover"].includes(action)
      || typeof token !== "string" || token.length > 2048
      || typeof requestId !== "string" || !/^[A-Za-z\d_-]{16,100}$/.test(requestId)) throw new TurnFileUndoError("invalid_request", 400);
    return { statusCode: 200, body: await service.execute({ sessionId, turnId, action: action as UndoAction, token, requestId }) };
  } catch (error) {
    const safe = error instanceof TurnFileUndoError ? error
      : error instanceof JsonBodyReadError ? new TurnFileUndoError("invalid_request", error.code === "request_body_too_large" ? 413 : 400)
        : new TurnFileUndoError("storage_error", 500);
    return { statusCode: safe.status, body: { error: safe.code, message: safe.message } };
  }
}
