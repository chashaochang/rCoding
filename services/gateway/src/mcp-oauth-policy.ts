// 用户操作窗口与回调会话共用时限；这不是获取授权链接的 RPC 超时。
export const MCP_OAUTH_TIMEOUT_SECS = 600;
export const MCP_OAUTH_SESSION_TTL_MS = MCP_OAUTH_TIMEOUT_SECS * 1000;
