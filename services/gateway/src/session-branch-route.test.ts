import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { handleSessionBranchRoute } from "./session-branch-route.js";
import { SessionBranchError } from "./session-branch.js";
import type { BranchSessionRequest } from "./session-branch.js";
import type { RemoteSession } from "./session.js";

test("HTTP 分支接口只接收历史位置，成功先落盘，失败保留错误状态", async (t) => {
  const inputs: BranchSessionRequest[] = [];
  let flushed = 0;
  const server = http.createServer(async (req, res) => {
    const handled = await handleSessionBranchRoute(req, res, req.url!, {
      branch: async (input) => {
        inputs.push(input);
        if (input.lastTurnId === "running") throw new SessionBranchError("branch_turn_running", "尚未完成");
        if (input.lastTurnId === "quota") throw new SessionBranchError("handoff_summary_unavailable", "整理不可用", 409, "fixed-turn");
        return { id: "branch", status: "completed" } as RemoteSession;
      },
      flush: async () => { flushed++; },
      writeJson: (response, status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); },
    });
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const port = (server.address() as { port: number }).port;
  const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/sessions/source/branch`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const response = await post({ requestId: "request-1234567890", lastTurnId: "done" });
  assert.equal(response.status, 201);
  assert.equal(flushed, 1);
  assert.deepEqual(inputs[0], { sessionId: "source", requestId: "request-1234567890", lastTurnId: "done" });
  assert.equal((await post({ requestId: "request-1234567890", prompt: "不能自动执行" })).status, 400);
  assert.equal((await post({ requestId: "request-1234567890", lastTurnId: "running" })).status, 409);
  assert.equal((await post({ requestId: "x".repeat(4097) })).status, 413);
  const invalidJson = await fetch(`http://127.0.0.1:${port}/sessions/source/branch`, { method: "POST", body: "{" });
  assert.equal(invalidJson.status, 400);
  assert.equal(flushed, 1);
  const target = { requestId: "request-1234567890", lastTurnId: "done", targetProviderConfigId: "cfg-b", model: "model-b" };
  assert.equal((await post(target)).status, 201);
  assert.deepEqual(inputs.at(-1), { ...target, sessionId: "source" });
  assert.equal((await post({ requestId: target.requestId, model: "stray" })).status, 400);
  assert.equal((await post({ ...target, useExcerpt: "yes" })).status, 400);
  const quota = await post({ ...target, lastTurnId: "quota" });
  assert.equal(quota.status, 409); assert.equal((await quota.json()).lastTurnId, "fixed-turn");
});
