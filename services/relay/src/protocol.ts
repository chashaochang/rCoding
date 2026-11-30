export const RELAY_PROTOCOL_VERSION = 1 as const;

export type RelayHeaders = Record<string, string>;

interface RelayFrameBase<T extends string, P> {
  version: typeof RELAY_PROTOCOL_VERSION;
  type: T;
  requestId?: string;
  streamId?: string;
  payload: P;
}

export type GatewayRegisterFrame = RelayFrameBase<"gateway-register", {
  gatewayId: string;
  token: string;
  gatewayVersion: string;
}>;

export type GatewayReadyFrame = RelayFrameBase<"gateway-ready", {
  gatewayId: string;
}>;

export type RelayPingFrame = RelayFrameBase<"ping", { timestamp: string }>;
export type RelayPongFrame = RelayFrameBase<"pong", { timestamp: string }>;

export type RelayHttpRequestFrame = RelayFrameBase<"http-request", {
  method: string;
  path: string;
  headers: RelayHeaders;
  bodyBase64: string;
}> & { requestId: string };

export type RelayHttpResponseFrame = RelayFrameBase<"http-response", {
  statusCode: number;
  headers: RelayHeaders;
  bodyBase64: string;
}> & { requestId: string };

export type RelayCancelRequestFrame = RelayFrameBase<"cancel-request", {
  reason: string;
}> & { requestId: string };

export type RelayStreamOpenFrame = RelayFrameBase<"stream-open", {
  path: string;
  headers: RelayHeaders;
}> & { streamId: string };

export type RelayStreamDataFrame = RelayFrameBase<"stream-data", {
  binary: boolean;
  dataBase64: string;
}> & { streamId: string };

export type RelayStreamCloseFrame = RelayFrameBase<"stream-close", {
  code?: number;
  reason?: string;
}> & { streamId: string };

export type RelayErrorFrame = RelayFrameBase<"error", {
  code: string;
  message: string;
}>;

export type RelayFrame =
  | GatewayRegisterFrame
  | GatewayReadyFrame
  | RelayPingFrame
  | RelayPongFrame
  | RelayHttpRequestFrame
  | RelayHttpResponseFrame
  | RelayCancelRequestFrame
  | RelayStreamOpenFrame
  | RelayStreamDataFrame
  | RelayStreamCloseFrame
  | RelayErrorFrame;

export type GatewayInboundFrame =
  | RelayHttpRequestFrame
  | RelayCancelRequestFrame
  | RelayStreamOpenFrame
  | RelayStreamDataFrame
  | RelayStreamCloseFrame
  | RelayPingFrame
  | GatewayReadyFrame
  | RelayErrorFrame;

export type GatewayOutboundFrame =
  | GatewayRegisterFrame
  | RelayHttpResponseFrame
  | RelayStreamDataFrame
  | RelayStreamCloseFrame
  | RelayPongFrame
  | RelayErrorFrame;
