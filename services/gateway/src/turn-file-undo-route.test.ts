import assert from "node:assert/strict";
import test from "node:test";
import { handleTurnFileUndoRoute } from "./turn-file-undo-route.js";
import { JsonBodyReadError } from "./http-json-body.js";
import { TurnFileUndoError, type UndoPreview } from "./turn-file-undo-types.js";

test("轮次路由先认证，限制方法、ID、正文和任意路径注入", async () => {
  const calls: unknown[] = [];
  const service = { preview: async (...args: unknown[]) => { calls.push(args); return {} as UndoPreview; },
    execute: async (...args: unknown[]) => { calls.push(args); return {} as UndoPreview; } };
  const request = { method: "GET", pathname: "/sessions/s1/turns/t1/file-undo", authorized: true, readBody: async (): Promise<unknown> => ({}) };
  assert.equal((await handleTurnFileUndoRoute({ ...request, authorized: false }, service))?.statusCode, 401);
  assert.equal((await handleTurnFileUndoRoute({ ...request, method: "DELETE" }, service))?.statusCode, 405);
  for (const id of ["%", "%2fetc", "a".repeat(129)]) {
    assert.equal((await handleTurnFileUndoRoute({ ...request, pathname: `/sessions/s1/turns/${id}/file-undo` }, service))?.statusCode, 400);
  }
  for (const body of [null, [], {}, { action: "erase", requestId: "request-valid-0001", token: "abc" }, { action: "undo", requestId: "request-valid-0001", token: "abc", path: "/etc/passwd" }]) {
    assert.equal((await handleTurnFileUndoRoute({ ...request, method: "POST", readBody: async () => body }, service))?.statusCode, 400);
  }
  assert.equal(calls.length, 0);
  assert.equal((await handleTurnFileUndoRoute(request, service))?.statusCode, 200);
  const input = { action: "undo", requestId: "request-valid-0001", token: "abc" };
  assert.equal((await handleTurnFileUndoRoute({ ...request, method: "POST", readBody: async () => input }, service))?.statusCode, 200);
  assert.deepEqual(calls, [["s1", "t1"], [{ sessionId: "s1", turnId: "t1", ...input }]]);
});

test("错误输出不泄露文件正文或内部路径，冲突和超限可区分", async () => {
  for (const [error, expected] of [[new TurnFileUndoError("conflict"), 409], [new Error("SECRET /private/source"), 500], [new JsonBodyReadError("request_body_too_large"), 413]] as const) {
    const result = await handleTurnFileUndoRoute({ method: "GET", pathname: "/sessions/s1/turns/t1/file-undo", authorized: true, readBody: async () => ({}) }, {
      preview: async () => { throw error; }, execute: async () => { throw error; },
    });
    assert.equal(result?.statusCode, expected);
    assert.ok(!JSON.stringify(result?.body).includes("SECRET"));
  }
});
