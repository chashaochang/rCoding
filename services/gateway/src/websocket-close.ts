const WEBSOCKET_CONNECTING = 0;
const WEBSOCKET_OPEN = 1;
const DEFAULT_CLOSE_CODE = 1011;
const MAX_CLOSE_REASON_BYTES = 123;

export interface WebSocketCloseTarget {
  readyState: number;
  close(code?: number, reason?: string): void;
  terminate(): void;
}

export interface WebSocketCloseResult {
  code: number;
  reason: string;
  codeWasNormalized: boolean;
  terminated: boolean;
  skipped: boolean;
  closeFailed: boolean;
}

/**
 * Relay JSON 控制面可以描述 1005/1006 等观测状态，但仍限制在 WebSocket 关闭码空间内。
 */
export function normalizeObservedWebSocketCloseCode(value: unknown): number {
  return Number.isInteger(value) && Number(value) >= 1000 && Number(value) <= 4999
    ? Number(value)
    : DEFAULT_CLOSE_CODE;
}

/** 真实关闭帧必须排除协议保留码以及尚未分配给线上的 1015-2999 区间。 */
export function normalizeSendableWebSocketCloseCode(value: unknown): number {
  if (!Number.isInteger(value)) {
    return DEFAULT_CLOSE_CODE;
  }
  const code = Number(value);
  if (
    (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006)
    || (code >= 3000 && code <= 4999)
  ) {
    return code;
  }
  return DEFAULT_CLOSE_CODE;
}

export function truncateWebSocketCloseReason(value: unknown): string {
  const reason = typeof value === "string"
    ? value
    : value === undefined || value === null
      ? ""
      : String(value);
  if (Buffer.byteLength(reason, "utf8") <= MAX_CLOSE_REASON_BYTES) {
    return reason;
  }

  let bytes = 0;
  let truncated = "";
  for (const character of reason) {
    const characterBytes = Buffer.byteLength(character, "utf8");
    if (bytes + characterBytes > MAX_CLOSE_REASON_BYTES) {
      break;
    }
    truncated += character;
    bytes += characterBytes;
  }
  return truncated;
}

export function closeWebSocketSafely(
  socket: WebSocketCloseTarget,
  code: unknown,
  reason: unknown,
): WebSocketCloseResult {
  const normalizedCode = normalizeSendableWebSocketCloseCode(code);
  const normalizedReason = truncateWebSocketCloseReason(reason);
  const result: WebSocketCloseResult = {
    code: normalizedCode,
    reason: normalizedReason,
    codeWasNormalized: normalizedCode !== code,
    terminated: false,
    skipped: false,
    closeFailed: false,
  };

  // CONNECTING 阶段还不能发送关闭帧，直接终止可避免 ws 抛出连接尚未建立的异常。
  if (socket.readyState === WEBSOCKET_CONNECTING) {
    result.terminated = true;
    try {
      socket.terminate();
    } catch {
      // 关闭路径必须保持幂等，终止失败不能升级为进程级异常。
    }
    return result;
  }
  if (socket.readyState !== WEBSOCKET_OPEN) {
    result.skipped = true;
    return result;
  }

  try {
    socket.close(normalizedCode, normalizedReason);
  } catch {
    result.closeFailed = true;
    result.terminated = true;
    try {
      socket.terminate();
    } catch {
      // 同上，异常连接的最终清理不再向上传播。
    }
  }
  return result;
}
