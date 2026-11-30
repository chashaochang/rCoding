import { gatewayWebOrigin } from "./gateway-url.js";

const ALLOWED_PERMISSIONS = new Set([
  "clipboard-sanitized-write",
  "clipboard-write",
]);

function normalizedOrigin(value) {
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

export function isPermissionAllowed(permission, requestingOrigin, gatewayOrigin) {
  if (!ALLOWED_PERMISSIONS.has(String(permission || ""))) {
    return false;
  }
  const requestOrigin = normalizedOrigin(requestingOrigin);
  try {
    return Boolean(requestOrigin) && requestOrigin === gatewayWebOrigin(gatewayOrigin);
  } catch {
    return false;
  }
}
