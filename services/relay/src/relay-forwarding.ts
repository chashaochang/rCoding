import type http from "node:http";
import { randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { RelayConfig } from "./config.js";
import type { RelayHeaders } from "./protocol.js";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

/**
 * Relay 在删除客户端自带代理头之后，补写由 Relay 自己确认的来源信息。
 * Gateway 只有在请求经本机 Relay 客户端转入且带 x-rcodex-relay 时才信任这些头。
 */
export function buildForwardingHeaders(input: {
  config: Pick<RelayConfig, "publicBaseDomain">;
  publicPathPrefix: string;
  request: http.IncomingMessage;
  requestId: string;
}): RelayHeaders {
  const clientAddress = resolveClientAddress(
    input.request.socket.remoteAddress,
    input.request.headers["x-forwarded-for"],
  );
  return {
    "x-forwarded-proto": "https",
    "x-forwarded-host": input.config.publicBaseDomain,
    "x-forwarded-prefix": input.publicPathPrefix,
    ...(clientAddress ? { "x-forwarded-for": clientAddress } : {}),
    "x-request-id": input.requestId,
    "x-rcodex-relay": "1",
  };
}

/** 透传合法的客户端请求 ID，否则生成新的，便于 App、Relay、Gateway 日志对齐。 */
export function resolveRequestId(value: string | string[] | undefined): string {
  const candidate = Array.isArray(value) ? value[0] : value;
  return candidate && REQUEST_ID_PATTERN.test(candidate) ? candidate : randomUUID();
}

/**
 * 只信任本机单层反向代理（如 Caddy/Nginx）写入的 X-Forwarded-For 最后一段；
 * 直接暴露公网时使用 socket 地址，避免客户端伪造。
 */
export function resolveClientAddress(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
): string | undefined {
  const socketAddress = normalizeAddress(remoteAddress);
  if (!isLoopback(socketAddress) || typeof forwardedFor !== "string") {
    return socketAddress;
  }
  const last = forwardedFor.split(",").pop()?.trim() ?? "";
  return isIP(last) !== 0 ? last : socketAddress;
}

function normalizeAddress(value: string | undefined): string | undefined {
  if (!value) {
    return undefined;
  }
  return value.toLowerCase().startsWith("::ffff:") ? value.slice(7) : value;
}

function isLoopback(value: string | undefined): boolean {
  return value === "::1" || (value !== undefined && isIP(value) === 4 && value.startsWith("127."));
}
