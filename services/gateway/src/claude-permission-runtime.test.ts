import assert from "node:assert/strict";
import test from "node:test";
import type { query } from "@anthropic-ai/claude-agent-sdk";
import { ClaudeCodeRuntimeClient, type ClaudeRuntimeEvent } from "./claude-code-runtime-client.js";
import { loadGatewayConfig } from "./config.js";

test("Claude SDK init/status 的实际模式用于审批及拒绝，hook 仅采集不重试", async () => {
  let options: NonNullable<Parameters<typeof query>[0]["options"]>;
  const events: ClaudeRuntimeEvent[] = [];
  async function* messages() {
    yield { type: "system", subtype: "init", session_id: "p", permissionMode: "auto" };
    const hook = options.hooks!.PermissionDenied![0]!.hooks[0]!;
    assert.deepEqual(await hook({ hook_event_name: "PermissionDenied", session_id: "p", cwd: "/tmp",
      transcript_path: "/tmp/mock", tool_name: "Bash", tool_use_id: "denied", tool_input: { command: "pwd" },
      reason: "Blocked by classifier", permission_mode: "auto" }, "denied", { signal: new AbortController().signal }), {});
    yield { type: "system", subtype: "status", session_id: "p", permissionMode: "default" };
    const result = await options.canUseTool!("Bash", { command: "pwd" }, {
      signal: new AbortController().signal, toolUseID: "ask", suggestions: [],
    });
    assert.equal(result.behavior, "allow");
    yield { type: "result", subtype: "success", session_id: "p", permission_denials: [] };
  }
  const client = new ClaudeCodeRuntimeClient(loadGatewayConfig({ GATEWAY_ENABLE_CLAUDE_CODE: "true" }), ((input) => {
    options = input.options!;
    return Object.assign(messages(), { interrupt: async () => {} }) as never;
  }) as typeof query);
  client.onEvent(event => {
    events.push(event);
    if (event.type === "approval-requested") {
      assert.equal(event.rawEvent.permissionMode, "default");
      assert.equal(event.rawEvent.toolUseId, "ask");
      client.resolvePermission(event.backendRequestId, "approved");
    }
  });
  const finished = new Promise<void>(resolve => client.onEvent(event => { if (event.type === "finished") resolve(); }));
  await client.startTurn({ sessionId: "s", workspacePath: "/tmp", prompt: "fixture" });
  await finished;
  assert.equal(events.filter(event => event.type === "approval-requested").length, 1);
  const denial = JSON.stringify(events.filter(event => event.type === "agent-runtime"));
  assert.match(denial, /permissionDenied/);
  assert.match(denial, /Blocked by classifier/);
  assert.match(denial, /"mode":"auto"/);
});
