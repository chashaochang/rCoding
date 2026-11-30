export interface SessionChildRouteMatch {
  sessionId: string;
}

export function matchSessionChildRoute(
  url: string,
  childPath: string,
): SessionChildRouteMatch | undefined {
  const routePath = url.split("?")[0];
  const suffix = childPath.startsWith("/") ? childPath : `/${childPath}`;

  if (!routePath.startsWith("/sessions/") || !routePath.endsWith(suffix)) {
    return undefined;
  }

  const encodedSessionId = routePath.slice(
    "/sessions/".length,
    routePath.length - suffix.length,
  );
  if (!encodedSessionId || encodedSessionId.includes("/")) {
    return undefined;
  }

  return {
    sessionId: decodeURIComponent(encodedSessionId),
  };
}
