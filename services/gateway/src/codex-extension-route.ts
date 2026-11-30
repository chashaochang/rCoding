export type CodexExtensionRoute =
  | { kind: "skills-list" }
  | { kind: "skill-update"; id: string }
  | { kind: "plugins-list" }
  | { kind: "plugin-detail"; id: string }
  | { kind: "plugin-install" }
  | { kind: "plugin-uninstall"; id: string }
  | { kind: "mcp-list" }
  | { kind: "mcp-refresh" }
  | { kind: "apps-list" }
  | { kind: "hooks-list" }
  | { kind: "mcp-oauth-callback-submit" }
  | { kind: "mcp-oauth"; id: string };

export function matchCodexExtensionRoute(
  method: string,
  pathname: string,
): CodexExtensionRoute | undefined {
  if (method === "GET" && pathname === "/codex/extensions/skills") {
    return { kind: "skills-list" };
  }
  if (method === "GET" && pathname === "/codex/extensions/plugins") {
    return { kind: "plugins-list" };
  }
  if (method === "POST" && pathname === "/codex/extensions/plugins/install") {
    return { kind: "plugin-install" };
  }
  if (method === "GET" && pathname === "/codex/extensions/mcp-servers") {
    return { kind: "mcp-list" };
  }
  if (method === "POST" && pathname === "/codex/extensions/mcp-servers/refresh") {
    return { kind: "mcp-refresh" };
  }
  if (method === "GET" && pathname === "/codex/extensions/apps") {
    return { kind: "apps-list" };
  }
  if (method === "GET" && pathname === "/codex/extensions/hooks") {
    return { kind: "hooks-list" };
  }
  if (
    method === "POST"
    && pathname === "/codex/extensions/mcp-oauth/callback"
  ) {
    return { kind: "mcp-oauth-callback-submit" };
  }
  const oauthMatch = pathname.match(
    /^\/codex\/extensions\/mcp-servers\/([^/]+)\/oauth$/,
  );
  if (method === "POST" && oauthMatch) {
    return { kind: "mcp-oauth", id: decodeURIComponent(oauthMatch[1] ?? "") };
  }

  const skillMatch = pathname.match(/^\/codex\/extensions\/skills\/([^/]+)$/);
  if (method === "PATCH" && skillMatch) {
    return { kind: "skill-update", id: decodeURIComponent(skillMatch[1] ?? "") };
  }
  const pluginMatch = pathname.match(/^\/codex\/extensions\/plugins\/([^/]+)$/);
  if (method === "GET" && pluginMatch) {
    return { kind: "plugin-detail", id: decodeURIComponent(pluginMatch[1] ?? "") };
  }
  if (method === "DELETE" && pluginMatch) {
    return { kind: "plugin-uninstall", id: decodeURIComponent(pluginMatch[1] ?? "") };
  }
  return undefined;
}

export function parseCodexSkillSelection(
  value: unknown,
): { name: string } | undefined {
  if (value == null) {
    return undefined;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Skill 参数格式不正确");
  }
  const record = value as Record<string, unknown>;
  if ("path" in record) {
    throw new Error("客户端不能提交 Skill 路径");
  }
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (!name) {
    throw new Error("Skill 名称不能为空");
  }
  return { name };
}
