import {
  gatewayWebOrigin,
  isUrlWithinGatewayScope,
} from "./gateway-url.js";

export const NAVIGATION_ACTION = Object.freeze({
  ALLOW: "allow",
  DENY: "deny",
  EXTERNAL: "external",
});

export function classifyNavigation(targetUrl, gatewayOrigin) {
  let target;
  try {
    target = new URL(targetUrl);
  } catch {
    return NAVIGATION_ACTION.DENY;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return NAVIGATION_ACTION.DENY;
  }
  try {
    if (isUrlWithinGatewayScope(target.href, gatewayOrigin)) {
      return NAVIGATION_ACTION.ALLOW;
    }
    // Relay 通过路径隔离 Gateway；同域但越过当前路径范围时必须直接阻止。
    return target.origin === gatewayWebOrigin(gatewayOrigin)
      ? NAVIGATION_ACTION.DENY
      : NAVIGATION_ACTION.EXTERNAL;
  } catch {
    return NAVIGATION_ACTION.DENY;
  }
}
