import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import test from "node:test";
import { handleCodexMemoryRead } from "./codex-memory-read-route.js";
import { isolateHttpRequest } from "./http-request-isolation.js";

test("重现停用配置读取记忆：返回503且服务继续响应，不泄露内部错误", async () => {
  let failure = "session_provider_config_disabled";
  const server = http.createServer(isolateHttpRequest(async (req, res) => {
    if (req.url === "/codex/memory") {
      await handleCodexMemoryRead(res, async () => { throw new Error(failure); });
    } else res.end("healthy");
  }, () => assert.fail("业务异常应由记忆接口处理")));
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  try {
    for (const value of ["session_provider_config_disabled", "session_provider_config_missing", "secret upstream message"]) {
      failure = value;
      const response = await fetch(base + "/codex/memory");
      assert.equal(response.status, value.startsWith("session_") ? 503 : 500);
      const body = await response.json();
      assert.equal(body.error, value.startsWith("session_") ? "memory_provider_unavailable" : "memory_read_failed");
      assert(!JSON.stringify(body).includes(value));
      assert.equal(await (await fetch(base + "/healthz")).text(), "healthy");
    }
  } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
});
