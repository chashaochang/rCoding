import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import test from "node:test";
import { readJsonBody } from "./http-json-body.js";
import { handleTurnFileUndoRoute } from "./turn-file-undo-route.js";
import { TurnFileUndoService } from "./turn-file-undo-service.js";
import { TurnFileUndoStore } from "./turn-file-undo-store.js";
import { UndoWorkspaceAccess } from "./turn-file-undo-files.js";
import type { RemoteSession } from "./session.js";

test("隔离 HTTP 预览、鉴权、整轮撤销、幂等与恢复完整走通", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-undo-http-"));
  const work = path.join(root, "work"); await fs.mkdir(work);
  const session = { id: "s1", provider: "codex", workspacePath: work, status: "completed" } as RemoteSession;
  const store = new TurnFileUndoStore(path.join(root, "records"));
  const service = new TurnFileUndoService({ store, access: new UndoWorkspaceAccess([root], store.root),
    getSession: (id) => id === "s1" ? session : undefined, listSessions: () => [session] });
  service.observe(session, "turn/started", { turn: { id: "t1" } });
  await fs.writeFile(path.join(work, "a"), "new\n");
  service.observe(session, "turn/diff/updated", { turnId: "t1", diff: "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+new\n" });
  service.observe(session, "turn/completed", { turn: { id: "t1" } });
  await service.flush();
  const server = http.createServer(async (req, res) => {
    const result = await handleTurnFileUndoRoute({ method: req.method!, pathname: req.url!,
      authorized: req.headers.authorization === "Bearer isolated-test", readBody: () => readJsonBody(req, 4096) }, service);
    res.writeHead(result?.statusCode ?? 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(result?.body ?? {}));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); await service.flush(); await fs.rm(root, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}/sessions/s1/turns/t1/file-undo`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: "Bearer isolated-test", "Content-Type": "application/json" };
  const preview = await fetch(url, { headers });
  assert.equal(preview.headers.get("Cache-Control"), "no-store");
  const before = await preview.json() as { token: string };
  const body = JSON.stringify({ action: "undo", token: before.token, requestId: "request-http-undo-0001" });
  for (let i = 0; i < 2; i++) {
    const response = await fetch(url, { method: "POST", headers, body });
    assert.equal(response.status, 200);
    assert.equal((await response.json() as { state: string }).state, "undone");
  }
  assert.equal(await fs.readFile(path.join(work, "a"), "utf8"), "old\n");
  const redo = await (await fetch(url, { headers })).json() as { token: string; completedRequestIds: string[] };
  assert.deepEqual(redo.completedRequestIds, ["request-http-undo-0001"]);
  const restored = await fetch(url, { method: "POST", headers, body: JSON.stringify({ action: "redo", token: redo.token, requestId: "request-http-redo-0001" }) });
  assert.equal(restored.status, 200);
  assert.equal(await fs.readFile(path.join(work, "a"), "utf8"), "new\n");
  assert.equal((await fetch(url, { method: "POST", headers, body: "x".repeat(4097) })).status, 413);
});
