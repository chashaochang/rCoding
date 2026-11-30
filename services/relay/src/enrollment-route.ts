import type http from "node:http";
import { isIP } from "node:net";
import type { RelayConfig } from "./config.js";
import type { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";
import type {
  RelayEnrollmentInput,
  RelayRegistryStore,
} from "./registry-store.js";

const ENROLLMENT_FIELDS = new Set([
  "version",
  "installationId",
  "installationSecret",
  "gatewayToken",
  "gatewayVersion",
]);

export function createEnrollmentRoute(options: {
  config: RelayConfig;
  store: Pick<RelayRegistryStore, "enroll">;
  limiter: RelayEnrollmentRateLimiter;
}): (request: http.IncomingMessage, response: http.ServerResponse) => Promise<boolean> {
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://relay.local");
    if (url.pathname !== "/relay/enrollments") {
      return false;
    }
    if (request.method !== "POST") {
      writeJson(response, 405, { error: "method_not_allowed" });
      return true;
    }
    const contentType = String(request.headers["content-type"] ?? "")
      .split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      writeJson(response, 415, { error: "relay_enrollment_content_type_invalid" });
      return true;
    }
    if (!options.limiter.consume(resolveEnrollmentSourceAddress(
      request.socket.remoteAddress,
      request.headers["x-forwarded-for"],
    ))) {
      response.setHeader("retry-after", "3600");
      writeJson(response, 429, { error: "relay_enrollment_rate_limited" });
      return true;
    }

    try {
      const body = await readEnrollmentBody(
        request,
        options.config.enrollmentBodyBytes,
      );
      const enrollment = parseEnrollment(body);
      const result = await options.store.enroll(enrollment);
      writeJson(response, result.created ? 201 : 200, {
        gatewayId: result.gateway.id,
        gatewayUrl: options.config.publicGatewayUrl,
        publicBaseUrl: gatewayPublicBaseUrl(
          options.config,
          result.gateway.id,
        ),
      });
    } catch (error) {
      const code = error instanceof Error ? error.message : "relay_enrollment_failed";
      const statusCode = enrollmentErrorStatus(code);
      if (statusCode === 503 && code !== "relay_gateway_capacity_reached") {
        console.error("[relay] 自动注册失败:", safeErrorCode(code));
      }
      writeJson(response, statusCode, {
        error: statusCode === 503 && code !== "relay_gateway_capacity_reached"
          ? "relay_enrollment_unavailable"
          : code,
      });
    }
    return true;
  };
}

export function resolveEnrollmentSourceAddress(
  remoteAddress: string | undefined,
  forwardedFor: string | string[] | undefined,
): string {
  const fallback = remoteAddress ?? "unknown";
  if (!isLoopbackAddress(remoteAddress) || typeof forwardedFor !== "string") {
    return fallback;
  }
  const candidate = forwardedFor.trim();
  // Relay 仅支持本机单层反向代理；拒绝代理链，避免客户端伪造首段地址绕过限流。
  if (!candidate || candidate.length > 64 || candidate.includes(",")) {
    return fallback;
  }
  return isIP(candidate) === 0 ? fallback : candidate;
}

function isLoopbackAddress(value: string | undefined): boolean {
  if (!value) {
    return false;
  }
  if (value === "::1") {
    return true;
  }
  const normalized = value.toLowerCase().startsWith("::ffff:")
    ? value.slice("::ffff:".length)
    : value;
  return isIP(normalized) === 4 && normalized.startsWith("127.");
}

function parseEnrollment(value: unknown): RelayEnrollmentInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("relay_enrollment_invalid");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).some((key) => !ENROLLMENT_FIELDS.has(key))
    || Object.keys(record).length !== ENROLLMENT_FIELDS.size
    || record.version !== 1
    || typeof record.installationId !== "string"
    || typeof record.installationSecret !== "string"
    || typeof record.gatewayToken !== "string"
    || typeof record.gatewayVersion !== "string"
  ) {
    throw new Error("relay_enrollment_invalid");
  }
  return {
    installationId: record.installationId,
    installationSecret: record.installationSecret,
    gatewayToken: record.gatewayToken,
    gatewayVersion: record.gatewayVersion,
  };
}

async function readEnrollmentBody(
  request: http.IncomingMessage,
  maxBytes: number,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) {
      request.resume();
      throw new Error("relay_enrollment_too_large");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("relay_enrollment_invalid");
  }
}

function gatewayPublicBaseUrl(config: RelayConfig, gatewayId: string): string {
  // Gateway 控制连接可指向本机预览端口，但 App 公共地址始终使用正式 HTTPS 域名。
  return `https://${config.publicBaseDomain}/${gatewayId}`;
}

function enrollmentErrorStatus(code: string): number {
  switch (code) {
    case "relay_enrollment_invalid":
      return 400;
    case "relay_enrollment_too_large":
      return 413;
    case "relay_gateway_disabled":
      return 403;
    case "relay_enrollment_identity_conflict":
      return 409;
    case "relay_gateway_capacity_reached":
      return 503;
    default:
      return 503;
  }
}

function safeErrorCode(value: string): string {
  return /^[a-z0-9_]{1,80}$/.test(value) ? value : "relay_enrollment_failed";
}

function writeJson(
  response: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const serialized = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(serialized.length));
  response.setHeader("cache-control", "no-store");
  response.end(serialized);
}
