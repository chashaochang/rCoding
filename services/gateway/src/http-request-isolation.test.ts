import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import test from "node:test";
import { isolateHttpRequest } from "./http-request-isolation.js";

test("同步、异步请求异常及日志异常均不影响后续健康请求", async () => {
  const errors: unknown[] = [];
  const server = http.createServer(isolateHttpRequest((req, res) => {
    if (req.url === "/sync") throw new Error("sync failure");
    if (req.url === "/async") return Promise.reject(new Error("async failure"));
    res.end("healthy");
  }, (error) => { errors.push(error); throw new Error("logger failure"); }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const route of ["/sync", "/async", "/async"]) {
      const response = await fetch(base + route);
      assert.equal(response.status, 500);
      assert.equal((await response.json()).error, "internal_server_error");
      assert.equal(await (await fetch(base + "/healthz")).text(), "healthy");
    }
    assert.equal(errors.length, 3);
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});

test("流式响应开始后异常关闭连接，不追加错误 JSON", async () => {
  const server = http.createServer(isolateHttpRequest(async (req, res) => {
    if (req.url === "/stream") {
      res.write("partial");
      await new Promise((resolve) => setTimeout(resolve, 10));
      throw new Error("stream failure");
    }
    res.end("healthy");
  }, () => {}));
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const response = await fetch(base + "/stream");
    await assert.rejects(response.text());
    assert.equal(await (await fetch(base + "/healthz")).text(), "healthy");
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});
