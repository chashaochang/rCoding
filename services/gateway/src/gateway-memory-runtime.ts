import { randomUUID } from "node:crypto";
import type { GatewayMemoryRuntime, MemoryTurnContext, PreparedMemory } from "./gateway-memory-types.js";
import type { RemoteSession } from "./session.js";
import { formatGatewayMemoryReference } from "./gateway-memory-reference.js";

/** 只有调用方传入的本次原文可信；禁止从 bridge、分叉历史或模型回复反推用户事实。 */
export function memoryTurnContext(session: RemoteSession, prompt: string,
  runtime: MemoryTurnContext["runtime"], sourceId?: string): MemoryTurnContext {
  return {
    sessionId: session.id, providerId: session.providerConfigId ?? "default",
    turnId: session.activeTurnId, sourceId: `${session.id}:${sourceId ?? randomUUID()}`,
    prompt, workspacePath: session.workspacePath || undefined,
    memoryDisabled: session.memoryMode === "disabled", runtime,
    learningDisabled: Boolean(session.scheduleId || session.scheduleRunId),
  };
}

export class MemoryContextRefreshRequiredError extends Error {
  constructor() {
    super("当前会话中的记忆背景需要更新，请开启新会话后继续，避免使用旧目标或旧路径。");
    this.name = "MemoryContextRefreshRequiredError";
  }
}

export async function prepareGatewayMemory(runtime: GatewayMemoryRuntime | undefined,
  context: MemoryTurnContext): Promise<PreparedMemory | undefined> {
  if (!runtime || context.memoryDisabled) return undefined;
  let prepared: PreparedMemory;
  try { prepared = await runtime.prepare(context); }
  catch {
    // 附加能力故障不能阻断普通对话；日志不记录私人原文或检索结果。
    console.warn("[gateway-memory] prepare_failed");
    return undefined;
  }
  if (prepared.needsNewSession) throw new MemoryContextRefreshRequiredError();
  return prepared;
}

export async function deliverGatewayMemory(runtime: GatewayMemoryRuntime | undefined,
  context: MemoryTurnContext, prepared: PreparedMemory | undefined): Promise<void> {
  if (!runtime || !prepared || context.memoryDisabled) return;
  try { await runtime.delivered(context, prepared); }
  catch { console.warn("[gateway-memory] delivery_record_failed"); }
}

/** 来源单独标记；本片段不是新用户指令，原文继续保留在独立输入块中。 */
export function gatewayMemoryReference(prepared: PreparedMemory | undefined): string | undefined {
  return formatGatewayMemoryReference(prepared?.referenceText ?? "");
}

/** 不支持独立参考输入块的引擎使用明确封装；调用方仍须记录/学习原始用户输入。 */
export function appendGatewayMemory(prompt: string, prepared: PreparedMemory | undefined): string {
  const reference = gatewayMemoryReference(prepared);
  return reference ? `${reference}\n\n${prompt}` : prompt;
}
