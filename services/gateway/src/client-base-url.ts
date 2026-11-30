const OFFICIAL_RELAY_HOST = "relay.rcodex.org";
const RELAY_GATEWAY_PATH = /^\/(gw-[a-f0-9]{16})\/?$/;

/** 规范化扫码登录返回给客户端的 Gateway 主地址。 */
export function normalizeClientBaseUrl(value: string): string | undefined {
  try {
    const parsed = new URL(value.trim());
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return undefined;
    }

    const hostname = parsed.hostname.toLowerCase();
    if (hostname === OFFICIAL_RELAY_HOST) {
      const gatewayMatch = RELAY_GATEWAY_PATH.exec(parsed.pathname);
      if (parsed.protocol !== "https:" || parsed.port || !gatewayMatch) {
        return undefined;
      }
      // Relay 依赖路径中的 Gateway ID 路由，不能像普通根地址一样清空 pathname。
      return `${parsed.origin}/${gatewayMatch[1]}`;
    }

    if (parsed.pathname !== "/") {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
}
