import assert from "node:assert/strict";
import { test } from "node:test";
import {
  matchCodexExtensionRoute,
  parseCodexSkillSelection,
} from "./codex-extension-route.js";

test("matchCodexExtensionRoute 识别扩展集合和详情路由", () => {
  assert.deepEqual(matchCodexExtensionRoute("GET", "/codex/extensions/skills"), {
    kind: "skills-list",
  });
  assert.deepEqual(
    matchCodexExtensionRoute("PATCH", "/codex/extensions/skills/skill%201"),
    { kind: "skill-update", id: "skill 1" },
  );
  assert.deepEqual(
    matchCodexExtensionRoute("GET", "/codex/extensions/plugins/plugin-1"),
    { kind: "plugin-detail", id: "plugin-1" },
  );
  assert.equal(matchCodexExtensionRoute("POST", "/codex/extensions/skills"), undefined);
  assert.deepEqual(matchCodexExtensionRoute("GET", "/codex/extensions/apps"), {
    kind: "apps-list",
  });
  assert.deepEqual(matchCodexExtensionRoute("GET", "/codex/extensions/hooks"), {
    kind: "hooks-list",
  });
  assert.deepEqual(
    matchCodexExtensionRoute("POST", "/codex/extensions/mcp-servers/refresh"),
    { kind: "mcp-refresh" },
  );
  assert.deepEqual(
    matchCodexExtensionRoute("POST", "/codex/extensions/mcp-oauth/callback"),
    { kind: "mcp-oauth-callback-submit" },
  );
  assert.equal(
    matchCodexExtensionRoute("GET", "/codex/extensions/mcp-oauth/callback"),
    undefined,
  );
  assert.deepEqual(
    matchCodexExtensionRoute(
      "POST",
      "/codex/extensions/mcp-servers/example%20mcp/oauth",
    ),
    { kind: "mcp-oauth", id: "example mcp" },
  );
});

test("parseCodexSkillSelection 只接受 Skill 名称并拒绝客户端路径", () => {
  assert.deepEqual(parseCodexSkillSelection({ name: "systematic-debugging" }), {
    name: "systematic-debugging",
  });
  assert.equal(parseCodexSkillSelection(undefined), undefined);
  assert.throws(
    () => parseCodexSkillSelection({ name: "debug", path: "/tmp/SKILL.md" }),
    /不能提交 Skill 路径/,
  );
  assert.throws(() => parseCodexSkillSelection({ name: "" }), /Skill 名称不能为空/);
});
