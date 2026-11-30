export const GATEWAY_RELAY_PROTOCOL_VERSION = 1 as const;

export type GatewayRelayHeaders = Record<string, string>;

export type GatewayRelayFrame = {
  version: 1;
  type: string;
  requestId?: string;
  streamId?: string;
  payload: Record<string, unknown>;
};

export function parseGatewayRelayFrame(
  raw: string,
  maxFrameBytes = 28 * 1024 * 1024,
): GatewayRelayFrame | undefined {
  if (Buffer.byteLength(raw, "utf8") > maxFrameBytes) {
    return undefined;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!decoded || typeof decoded !== "object" || Array.isArray(decoded)) {
    return undefined;
  }
  const frame = decoded as Record<string, unknown>;
  if (
    frame.version !== GATEWAY_RELAY_PROTOCOL_VERSION
    || typeof frame.type !== "string"
    || !frame.payload
    || typeof frame.payload !== "object"
    || Array.isArray(frame.payload)
  ) {
    return undefined;
  }
  if (frame.requestId !== undefined && !validId(frame.requestId)) {
    return undefined;
  }
  if (frame.streamId !== undefined && !validId(frame.streamId)) {
    return undefined;
  }
  if (frame.type === "stream-close") {
    const payload = frame.payload as Record<string, unknown>;
    if (
      !validId(frame.streamId)
      || (payload.code !== undefined && !validObservedCloseCode(payload.code))
      || (
        payload.reason !== undefined
        && (typeof payload.reason !== "string" || payload.reason.length > 256)
      )
    ) {
      return undefined;
    }
  }
  return frame as GatewayRelayFrame;
}

function validId(value: unknown): value is string {
  return typeof value === "string"
    && /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/.test(value);
}

function validObservedCloseCode(value: unknown): boolean {
  return Number.isInteger(value) && Number(value) >= 1000 && Number(value) <= 4999;
}
