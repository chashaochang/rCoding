export class AssistantApiError extends Error {
  constructor(readonly code: string, message: string, readonly diagnostics?: Record<string, unknown>) {
    super(message);
    this.name = "AssistantApiError";
  }
}

export function assistantFailure(error: unknown, apiKey?: string, limit = 2000) {
  const raw = error instanceof Error ? error.message : "对话请求失败";
  const message = (apiKey ? raw.replaceAll(apiKey, "[已隐藏]") : raw)
    .replace(/(Bearer\s+)[\w.\-]+/gi, "$1[已隐藏]")
    .replace(/((?:api[_-]?key|token|password|secret)["']?\s*[=:]\s*["']?)[^\s,"';}]+/gi, "$1[已隐藏]").slice(0, limit);
  const code = error instanceof AssistantApiError ? error.code
    : /超时|timeout/i.test(message) ? "assistant_timeout"
    : /HTTP \d{3}/.test(message) ? "assistant_upstream_error"
    : /提前结束|未完整完成|未完成|片段不一致|工具调用不完整/.test(message) ? "assistant_incomplete_response"
    : "assistant_request_failed";
  return { code, message };
}
