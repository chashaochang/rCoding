import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import test from "node:test";
import { observeSessionSteerResponse } from "./session-steer-observer.js";

for (const accepted of [true, false]) {
  test(`插话诊断记录${accepted ? "接收" : "拒绝"}状态且不包含请求秘密`, async (t) => {
    const entries: Record<string, unknown>[] = [];
    const server = http.createServer((req, res) => {
      const observer = observeSessionSteerResponse(res, "session-test", (entry) => entries.push({ ...entry }));
      if (accepted) observer.markAccepted();
      req.resume();
      res.writeHead(accepted ? 200 : 409, { "content-type": "application/json" });
      res.end("{}");
    });
    t.after(() => server.close());
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const port = (server.address() as { port: number }).port;
    const response = await fetch(`http://127.0.0.1:${port}/sessions/session-test/steer`, {
      method: "POST",
      headers: { authorization: "Bearer private-token" },
      body: JSON.stringify({ prompt: "private-prompt" }),
    });
    await response.text();
    assert.equal(response.status, accepted ? 200 : 409);
    assert.deepEqual(entries.map((entry) => entry.event), ["received", "response_finished"]);
    assert.equal(entries[1].accepted, accepted);
    assert.equal(entries[1].statusCode, response.status);
    assert.equal(entries[1].requestId, response.headers.get("x-rcodex-request-id"));
    assert.equal(typeof entries[1].durationMs, "number");
    assert.doesNotMatch(JSON.stringify(entries), /private-token|private-prompt|authorization/);
  });
}

test("手机提前断开后仍记录 SDK 的迟到接收确认", { timeout: 2000 }, async (t) => {
  const entries: Record<string, unknown>[] = [];
  let accept: () => void = () => {};
  let arrived!: () => void;
  let disconnected!: () => void;
  const requestArrived = new Promise<void>((resolve) => { arrived = resolve; });
  const responseClosed = new Promise<void>((resolve) => { disconnected = resolve; });
  const server = http.createServer((req, res) => {
    const observer = observeSessionSteerResponse(res, "session-test", (entry) => {
      entries.push({ ...entry });
      if (entry.event === "response_closed") disconnected();
    });
    accept = observer.markAccepted;
    req.resume();
    arrived();
  });
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  const request = http.request({ host: "127.0.0.1", port, path: "/steer", method: "POST" });
  request.on("error", () => {});
  request.end("{}");
  await requestArrived;
  request.destroy();
  await responseClosed;
  accept();
  accept();
  assert.deepEqual(entries.map((entry) => entry.event), ["received", "response_closed", "accepted_after_disconnect"]);
  assert.equal(entries[1].statusCode, undefined);
  assert.equal(entries[2].accepted, true);
});

test("诊断写入失败不会使插话响应失败", async (t) => {
  const server = http.createServer((_req, res) => {
    observeSessionSteerResponse(res, "session-test", () => { throw new Error("log failed"); }).markAccepted();
    res.end("accepted");
  });
  t.after(() => server.close());
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = (server.address() as { port: number }).port;
  const response = await fetch(`http://127.0.0.1:${port}/`);
  assert.equal(await response.text(), "accepted");
});
