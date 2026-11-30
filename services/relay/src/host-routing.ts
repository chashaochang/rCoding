export interface GatewayPathRoute {
  gatewayId: string;
  publicPathPrefix: string;
  upstreamPath: string;
}

const GATEWAY_ID_PATH_PREFIX = /^\/(gw-[a-f0-9]{16})(?=\/|\?|$)/;
const NESTED_GATEWAY_PATH = /^\/gw-[a-f0-9]{16}(?:\/|$)/;

export function gatewayRouteFromUrl(
  requestUrl: string | undefined,
): GatewayPathRoute | undefined {
  if (!requestUrl) {
    return undefined;
  }
  const match = GATEWAY_ID_PATH_PREFIX.exec(requestUrl);
  const gatewayId = match?.[1];
  if (!match || !gatewayId) {
    return undefined;
  }

  const suffix = requestUrl.slice(match[0].length);
  const upstreamPath = suffix === ""
    ? "/"
    : suffix.startsWith("?")
      ? `/${suffix}`
      : suffix;
  const queryIndex = upstreamPath.indexOf("?");
  const upstreamPathname = queryIndex >= 0
    ? upstreamPath.slice(0, queryIndex)
    : upstreamPath;
  // 不允许把第二个 Gateway ID 当成业务路径，避免形成含糊的嵌套路由。
  if (NESTED_GATEWAY_PATH.test(upstreamPathname)) {
    return undefined;
  }

  return {
    gatewayId,
    publicPathPrefix: `/${gatewayId}`,
    upstreamPath,
  };
}
