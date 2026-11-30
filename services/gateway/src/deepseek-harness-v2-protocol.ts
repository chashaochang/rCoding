import { randomUUID } from "node:crypto";

/** DSH 0.2 将旧点号 RPC 替换为 Typert Remote；仅映射接入实际使用的端点。 */
export function harnessV2Request(method: string, payload: Record<string, unknown>): {
  method: string; payload: Record<string, unknown>;
} {
  if (method === "$events/result") return { method, payload };
  if (method === "llm.models") return { method: "session/modelCatalog", payload: { args: {} } };
  if (method === "agentPreset.list") return { method: "agentPresets/list", payload: { args: {} } };
  if (method === "commands/execute") {
    const args = payload.args as Record<string, unknown>;
    return { method, payload: { args: { agentId: args.agentId, line: args.line, submittedAttachments: [] } } };
  }
  const target = method === "skill.list" ? "skills/list" : method.replace(".", "/");
  return { method: target, payload: { args: { request: {
    ...payload, ...(method === "session.prompt" ? { requestId: randomUUID() } : {}),
  } } } };
}
