const SENSITIVE_QUERY_KEY = /(?:token|key|password|secret|credential)/i;

export interface GatewayRelayLogContext {
  gatewayId: string;
  connectionId: string;
  frameType?: string;
  requestId?: string;
  streamId?: string;
  method?: string;
  path?: string;
  requestBytes?: number;
  responseBytes?: number;
  bufferedBytes?: number;
  frameBytes?: number;
  reason?: string;
}

export function logGatewayRelayWarning(
  event: string,
  context: GatewayRelayLogContext,
  error?: unknown,
): void {
  console.warn(`[gateway-relay] ${JSON.stringify({
    timestamp: new Date().toISOString(),
    event,
    ...context,
    ...(error === undefined ? {} : { error: serializeError(error) }),
  })}`);
}

export function redactRelayRequestPath(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  try {
    const parsed = new URL(value, "http://127.0.0.1");
    for (const key of parsed.searchParams.keys()) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        parsed.searchParams.set(key, "hidden");
      }
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return value.slice(0, 512);
  }
}

function serializeError(error: unknown): Record<string, string> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      ...(error.stack ? { stack: error.stack } : {}),
    };
  }
  return { message: String(error) };
}
