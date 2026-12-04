import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { clearCodexMcpOauthCallbackOverrides } from "./codex-mcp-oauth-migration.js";

test("启动迁移清理旧 MCP OAuth 公网回调配置", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-mcp-oauth-migration-"));
  try {
    const configPath = path.join(dir, "config.toml");
    writeFileSync(
      configPath,
      [
        'mcp_oauth_callback_url = "https://code.rcodex.org/codex/extensions/mcp-oauth/callback"',
        "mcp_oauth_callback_port = 34271",
        "",
        "[mcp_servers.figma]",
        'url = "https://mcp.figma.com/mcp"',
        "",
      ].join("\n"),
    );

    assert.equal(await clearCodexMcpOauthCallbackOverrides(configPath), true);
    const content = readFileSync(configPath, "utf8");
    assert.doesNotMatch(content, /^mcp_oauth_callback_/m);
    assert.match(content, /\[mcp_servers\.figma\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("启动迁移在文件不存在或配置未变化时不写入", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-mcp-oauth-migration-"));
  try {
    const missingPath = path.join(dir, "missing.toml");
    assert.equal(await clearCodexMcpOauthCallbackOverrides(missingPath), false);

    const configPath = path.join(dir, "config.toml");
    writeFileSync(configPath, 'model = "gpt-5.4"\n');
    const before = statSync(configPath).mtimeMs;
    assert.equal(await clearCodexMcpOauthCallbackOverrides(configPath), false);
    assert.equal(statSync(configPath).mtimeMs, before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
