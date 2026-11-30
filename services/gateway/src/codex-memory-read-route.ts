import type { ServerResponse } from "node:http";
import type { CodexMemorySettings } from "./codex-memory-service.js";

/** 停用或移除 Provider 属于服务暂不可用，不应中断其他会话。 */
export async function handleCodexMemoryRead(
  res: ServerResponse,
  readSettings: () => Promise<CodexMemorySettings>,
): Promise<void> {
  let status = 200;
  let body: unknown;
  try {
    body = { config: await readSettings() };
  } catch (error) {
    const unavailable = error instanceof Error
      && ["session_provider_config_disabled", "session_provider_config_missing"].includes(error.message);
    status = unavailable ? 503 : 500;
    body = {
      error: unavailable ? "memory_provider_unavailable" : "memory_read_failed",
      message: unavailable ? "记忆服务配置未启用或已移除，请检查 Provider 配置。" : "读取记忆配置失败，请稍后重试。",
    };
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(body));
}
