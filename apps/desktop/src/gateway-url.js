const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const DIRECT_PATHS = new Set(["/", "/console", "/console/"]);
const RELAY_HOST = "relay.rcodex.org";
const RELAY_PATH_PATTERN = /^\/(gw-[a-f0-9]{16})(?:\/console)?\/?$/;
const SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;

function relayGatewayId(url) {
  if (url.protocol !== "https:" || url.hostname !== RELAY_HOST || url.port) {
    return "";
  }
  return RELAY_PATH_PATTERN.exec(url.pathname)?.[1] || "";
}

export function normalizeGatewayOrigin(rawValue) {
  let value = String(rawValue ?? "").trim();
  if (!value) {
    throw new Error("请输入 Gateway 地址。");
  }
  if (!SCHEME_PATTERN.test(value)) {
    let relayCandidate;
    try {
      relayCandidate = new URL(`https://${value}`);
    } catch {
      throw new Error("Gateway 地址格式不正确。");
    }
    value = relayCandidate.hostname === RELAY_HOST
      ? `https://${value}`
      : `http://${value}`;
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Gateway 地址格式不正确。");
  }
  if (!ALLOWED_PROTOCOLS.has(url.protocol)) {
    throw new Error("Gateway 地址只支持 HTTP 或 HTTPS。");
  }
  if (url.username || url.password) {
    throw new Error("Gateway 地址不能包含用户名或密码。");
  }
  if (url.search) {
    throw new Error("Gateway 地址不能包含查询参数。");
  }
  if (url.hash) {
    throw new Error("Gateway 地址不能包含片段。");
  }

  if (url.hostname === RELAY_HOST) {
    const gatewayId = relayGatewayId(url);
    if (!gatewayId) {
      throw new Error("官方 Relay 地址必须使用 HTTPS 和有效的 Gateway ID。");
    }
    return `https://${RELAY_HOST}/${gatewayId}`;
  }

  if (!DIRECT_PATHS.has(url.pathname)) {
    throw new Error("只能填写 Gateway 根地址、Console 地址或官方 Relay 地址。");
  }
  return url.origin;
}

export function gatewayWebOrigin(baseUrl) {
  return new URL(normalizeGatewayOrigin(baseUrl)).origin;
}

export function gatewayRoutePrefix(baseUrl) {
  const normalized = normalizeGatewayOrigin(baseUrl);
  const url = new URL(normalized);
  return relayGatewayId(url) ? url.pathname : "";
}

export function gatewayStoragePartition(baseUrl) {
  const prefix = gatewayRoutePrefix(baseUrl);
  return prefix
    ? `persist:rcodex-console-relay-${prefix.slice(1)}`
    : "persist:rcodex-console";
}

export function isUrlWithinGatewayScope(targetUrl, baseUrl) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return false;
  }
  if (!ALLOWED_PROTOCOLS.has(target.protocol)) {
    return false;
  }
  if (target.origin !== gatewayWebOrigin(baseUrl)) {
    return false;
  }
  const prefix = gatewayRoutePrefix(baseUrl);
  return !prefix
    || target.pathname === prefix
    || target.pathname.startsWith(`${prefix}/`);
}

function gatewayRouteUrl(baseUrl, route) {
  const normalized = normalizeGatewayOrigin(baseUrl);
  const suffix = String(route || "").startsWith("/") ? route : `/${route}`;
  return `${normalized}${suffix}`;
}

export function gatewayHealthUrl(baseUrl) {
  return gatewayRouteUrl(baseUrl, "/healthz");
}

export function gatewayConsoleUrl(baseUrl) {
  return gatewayRouteUrl(baseUrl, "/console");
}
