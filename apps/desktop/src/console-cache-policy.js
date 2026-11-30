import {
  gatewayRoutePrefix,
  gatewayWebOrigin,
} from "./gateway-url.js";

export const LONG_CONSOLE_CACHE_CONTROL = "public, max-age=31536000, immutable";

const STATIC_CONSOLE_EXTENSION_PATTERN = /\.(?:css|ico|js|mjs|png|svg|woff2)$/i;
const installedSessions = new WeakSet();

export function isConsoleStaticResource(targetUrl, gatewayOrigin) {
  let target;
  let expectedOrigin;
  let routePrefix;
  try {
    target = new URL(targetUrl);
    expectedOrigin = gatewayWebOrigin(gatewayOrigin);
    routePrefix = gatewayRoutePrefix(gatewayOrigin);
  } catch {
    return false;
  }
  if (target.origin !== expectedOrigin) return false;

  const consoleDocumentPath = `${routePrefix}/console`;
  // Desktop 会先通过 Gateway 版本判断是否清缓存，因此主 HTML 也可以长期复用。
  if (target.pathname === consoleDocumentPath) return true;

  const consolePrefix = `${consoleDocumentPath}/`;
  if (!target.pathname.startsWith(consolePrefix)) return false;
  const assetPath = target.pathname.slice(consolePrefix.length);
  return Boolean(assetPath) && STATIC_CONSOLE_EXTENSION_PATTERN.test(assetPath);
}

export function buildConsoleCacheHeaders(responseHeaders = {}) {
  const headers = {};
  for (const [name, value] of Object.entries(responseHeaders)) {
    if (["cache-control", "expires", "pragma"].includes(name.toLowerCase())) continue;
    headers[name] = value;
  }
  headers["Cache-Control"] = [LONG_CONSOLE_CACHE_CONTROL];
  return headers;
}

export function installConsoleCachePolicy(session, options = {}) {
  if (!session?.webRequest?.onHeadersReceived || installedSessions.has(session)) {
    return false;
  }
  installedSessions.add(session);
  const getGatewayOrigin = options.getGatewayOrigin || (() => "");
  session.webRequest.onHeadersReceived(
    { urls: ["http://*/*", "https://*/*"] },
    (details, callback) => {
      if (!isConsoleStaticResource(details.url, getGatewayOrigin())) {
        callback({});
        return;
      }
      callback({
        responseHeaders: buildConsoleCacheHeaders(details.responseHeaders),
      });
    },
  );
  return true;
}
