import { gatewayHealthUrl } from "./gateway-url.js";
import { normalizeConsoleVersion } from "./console-version.js";

const CERTIFICATE_ERROR_CODES = new Set([
  "CERT_HAS_EXPIRED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

const ERROR_MESSAGES = {
  certificate_error: "Gateway 的 HTTPS 证书无效，请检查证书配置。",
  connection_refused: "无法连接 Gateway，请确认服务已经启动。",
  dns_error: "无法解析 Gateway 地址，请检查域名或网络。",
  invalid_gateway: "目标地址不是可用的 rCoding Gateway。",
  network_error: "连接 Gateway 失败，请检查网络后重试。",
  timeout: "连接 Gateway 超时，请检查地址和网络。",
};

export class GatewayConnectionError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);
    this.name = "GatewayConnectionError";
    this.code = code;
    this.status = options.status;
  }
}

function sourceErrorCode(error) {
  return String(error?.cause?.code || error?.code || "").trim();
}

function mapNetworkError(error) {
  if (error?.name === "AbortError" || error?.name === "TimeoutError") {
    return "timeout";
  }
  const code = sourceErrorCode(error);
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
    return "dns_error";
  }
  if (code === "ECONNREFUSED") {
    return "connection_refused";
  }
  if (CERTIFICATE_ERROR_CODES.has(code)) {
    return "certificate_error";
  }
  return "network_error";
}

export async function probeGateway(origin, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    timeoutMs = 5000,
  } = options;

  let response;
  try {
    response = await fetchImpl(gatewayHealthUrl(origin), {
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const code = mapNetworkError(error);
    throw new GatewayConnectionError(code, ERROR_MESSAGES[code], { cause: error });
  }

  if (!response.ok) {
    throw new GatewayConnectionError(
      "http_error",
      `Gateway 返回 HTTP ${response.status}。`,
      { status: response.status },
    );
  }

  const body = await response.json().catch(() => undefined);
  const gatewayName = String(body?.gatewayName || "").trim();
  if (body?.ok !== true || !gatewayName) {
    throw new GatewayConnectionError(
      "invalid_gateway",
      ERROR_MESSAGES.invalid_gateway,
    );
  }

  const gatewayVersion = normalizeConsoleVersion(body?.gatewayVersion);
  return {
    origin,
    gatewayName,
    ...(gatewayVersion ? { gatewayVersion } : {}),
  };
}
