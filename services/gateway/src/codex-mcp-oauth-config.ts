const CALLBACK_URL_KEY_PATTERN = /^\s*mcp_oauth_callback_url\s*=/;
const CALLBACK_PORT_KEY_PATTERN = /^\s*mcp_oauth_callback_port\s*=/;
const TOML_SECTION_PATTERN = /^\s*\[[^\]]+\]\s*(?:#.*)?$/;

export function removeCodexMcpOauthCallbackOverrides(toml: string): string {
  const newline = toml.includes("\r\n") ? "\r\n" : "\n";
  const lines = toml.split(/\r?\n/);
  const output: string[] = [];
  let inRoot = true;
  let removed = false;

  for (const line of lines) {
    if (TOML_SECTION_PATTERN.test(line)) {
      inRoot = false;
    }
    if (
      inRoot
      && (CALLBACK_URL_KEY_PATTERN.test(line) || CALLBACK_PORT_KEY_PATTERN.test(line))
    ) {
      removed = true;
      continue;
    }
    output.push(line);
  }

  return removed ? output.join(newline) : toml;
}
