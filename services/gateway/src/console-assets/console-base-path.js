const GATEWAY_ID_SEGMENT = /^gw-[a-f0-9]{16}$/;

export function consoleBasePath(pathname = "") {
  const firstSegment = String(pathname).split("/", 3)[1] || "";
  return GATEWAY_ID_SEGMENT.test(firstSegment) ? `/${firstSegment}` : "";
}

export function withConsoleBasePath(path, basePath = "") {
  const value = String(path || "");
  if (
    !basePath
    || !value.startsWith("/")
    || value.startsWith("//")
    || value === basePath
    || value.startsWith(`${basePath}/`)
    || value.startsWith(`${basePath}?`)
  ) {
    return value;
  }
  return `${basePath}${value}`;
}

export function consoleWebSocketUrl(path, location, basePath) {
  const protocol = location?.protocol === "https:" ? "wss:" : "ws:";
  const resolvedBasePath = basePath ?? consoleBasePath(location?.pathname);
  return `${protocol}//${location?.host || ""}${withConsoleBasePath(path, resolvedBasePath)}`;
}
