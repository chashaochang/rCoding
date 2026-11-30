import type http from "node:http";
import type { RelayConfig } from "./config.js";
import { gatewayRouteFromUrl } from "./host-routing.js";
import type { RelayHeaders } from "./protocol.js";
import { buildForwardingHeaders, resolveRequestId } from "./relay-forwarding.js";
import { RelayRouteError, type RelayRouter } from "./relay-router.js";

const BLOCKED_HEADERS = new Set([
  "connection",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "forwarded",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-forwarded-prefix",
  "x-rcodex-relay",
  "x-request-id",
]);

export function sanitizeRelayHeaders(
  headers: http.IncomingHttpHeaders | RelayHeaders,
): RelayHeaders {
  const result: RelayHeaders = {};
  for (const [rawKey, rawValue] of Object.entries(headers)) {
    const key = rawKey.toLowerCase();
    if (BLOCKED_HEADERS.has(key) || rawValue === undefined) {
      continue;
    }
    const value = Array.isArray(rawValue) ? rawValue.join(", ") : String(rawValue);
    if (value.length <= 16 * 1024) {
      result[key] = value;
    }
  }
  return result;
}

export function isRelayE2eeAllowedHttpPath(upstreamPath: string): boolean {
  const queryIndex = upstreamPath.indexOf("?");
  const pathname = queryIndex >= 0 ? upstreamPath.slice(0, queryIndex) : upstreamPath;
  return (
    pathname === "/healthz"
    || pathname === "/e2ee/handshake"
    || pathname === "/e2ee/rpc"
    || pathname === "/"
    || pathname === "/console"
    || pathname.startsWith("/console/")
  );
}

export function createAppHttpProxy(
  config: RelayConfig,
  router: RelayRouter,
): (request: http.IncomingMessage, response: http.ServerResponse) => Promise<boolean> {
  return async (request, response) => {
    const route = gatewayRouteFromUrl(request.url);
    if (!route) {
      return false;
    }
    const requestId = resolveRequestId(request.headers["x-request-id"]);
    response.setHeader("x-request-id", requestId);
    if (config.requireE2ee && !isRelayE2eeAllowedHttpPath(route.upstreamPath)) {
      const body = Buffer.from(JSON.stringify({
        error: "relay_e2ee_required",
        message: "当前 Relay 已启用端到端加密，请升级客户端后重试。",
      }));
      response.statusCode = 426;
      response.setHeader("content-type", "application/json; charset=utf-8");
      response.setHeader("content-length", String(body.length));
      response.end(body);
      return true;
    }
    try {
      const body = await readBoundedBody(request, config.maxRequestBodyBytes);
      const upstream = await router.forwardHttp(route.gatewayId, {
        method: (request.method ?? "GET").toUpperCase(),
        path: route.upstreamPath,
        headers: {
          ...sanitizeRelayHeaders(request.headers),
          ...buildForwardingHeaders({
            config,
            publicPathPrefix: route.publicPathPrefix,
            request,
            requestId,
          }),
        },
        body,
      });
      response.statusCode = upstream.statusCode;
      for (const [key, value] of Object.entries(sanitizeRelayHeaders(upstream.headers))) {
        response.setHeader(
          key,
          key === "location"
            ? rewriteGatewayLocation(value, route.publicPathPrefix)
            : value,
        );
      }
      response.setHeader("content-length", String(upstream.body.length));
      response.end(upstream.body);
    } catch (error) {
      writeRelayError(response, error);
    }
    return true;
  };
}

export function rewriteGatewayLocation(
  location: string,
  publicPathPrefix: string,
): string {
  if (
    !location.startsWith("/")
    || location.startsWith("//")
    || location === publicPathPrefix
    || location.startsWith(`${publicPathPrefix}/`)
    || location.startsWith(`${publicPathPrefix}?`)
  ) {
    return location;
  }
  return `${publicPathPrefix}${location}`;
}

async function readBoundedBody(
  request: http.IncomingMessage,
  maxBytes: number,
): Promise<Buffer> {
  const declaredLength = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new RelayRouteError("relay_payload_too_large");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > maxBytes) {
      throw new RelayRouteError("relay_payload_too_large");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, total);
}

function writeRelayError(response: http.ServerResponse, error: unknown): void {
  const code = error instanceof RelayRouteError
    ? error.code
    : "relay_unavailable";
  const statusCode = code === "relay_gateway_not_found"
    ? 404
    : code === "relay_gateway_disabled"
      ? 403
      : code === "relay_payload_too_large"
        ? 413
        : code === "relay_gateway_busy"
          ? 429
          : code === "relay_request_timeout"
            ? 504
            : 503;
  const body = Buffer.from(JSON.stringify({
    error: code,
    message: relayErrorMessage(code),
  }));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(body.length));
  response.end(body);
}

function relayErrorMessage(code: string): string {
  switch (code) {
    case "relay_gateway_not_found":
      return "Gateway 不存在。";
    case "relay_gateway_disabled":
      return "Gateway 的远程访问已停用。";
    case "relay_gateway_offline":
      return "Gateway 当前不在线。";
    case "relay_gateway_busy":
      return "Gateway 当前连接过多，请稍后重试。";
    case "relay_request_timeout":
      return "Gateway 响应超时。";
    case "relay_payload_too_large":
      return "请求内容超过 Relay 内测限制。";
    default:
      return "Relay 暂时不可用。";
  }
}
