import assert from "node:assert/strict";
import test from "node:test";
import { removeCodexMcpOauthCallbackOverrides } from "./codex-mcp-oauth-config.js";

test("清理 MCP OAuth 只移除顶层回调覆盖键", () => {
  const current = [
    'model = "gpt-5.4"',
    'mcp_oauth_callback_url = "https://code.rcodex.org/codex/extensions/mcp-oauth/callback"',
    "mcp_oauth_callback_port = 34271",
    "",
    "[mcp_servers.figma]",
    'url = "https://mcp.figma.com/mcp"',
    'mcp_oauth_callback_url = "keep-section-value"',
    "",
  ].join("\n");

  const next = removeCodexMcpOauthCallbackOverrides(current);

  assert.match(next, /^model = "gpt-5\.4"/m);
  assert.doesNotMatch(next, /^mcp_oauth_callback_url = "https:\/\/code/m);
  assert.doesNotMatch(next, /^mcp_oauth_callback_port = 34271/m);
  assert.match(next, /\[mcp_servers\.figma\]/);
  assert.match(next, /mcp_oauth_callback_url = "keep-section-value"/);
});

test("清理 MCP OAuth 对无覆盖配置保持字节不变", () => {
  const current = [
    'model = "gpt-5.4"',
    "",
    "[mcp_servers.figma]",
    'url = "https://mcp.figma.com/mcp"',
    "",
  ].join("\n");

  assert.equal(removeCodexMcpOauthCallbackOverrides(current), current);
});
