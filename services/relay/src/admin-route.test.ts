import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { AdminAuthFailureLimiter, createAdminRoute } from "./admin-route.js";

test("管理认证失败限流：超过次数后拦截，窗口过期或认证成功后恢复", () => {
  const limiter = new AdminAuthFailureLimiter(3, 1_000, 10);
  for (let index = 0; index < 3; index += 1) {
    assert.equal(limiter.isBlocked("1.1.1.1", 0), false);
    limiter.recordFailure("1.1.1.1", 0);
  }
  assert.equal(limiter.isBlocked("1.1.1.1", 10), true);
  assert.equal(limiter.isBlocked("2.2.2.2", 10), false);
  assert.equal(limiter.isBlocked("1.1.1.1", 1_001), false);

  limiter.recordFailure("3.3.3.3", 0);
  limiter.recordFailure("3.3.3.3", 0);
  limiter.reset("3.3.3.3");
  limiter.recordFailure("3.3.3.3", 0);
  assert.equal(limiter.isBlocked("3.3.3.3", 0), false);
});

test("管理认证失败限流：跟踪来源数量有上限", () => {
  const limiter = new AdminAuthFailureLimiter(1, 60_000, 2);
  limiter.recordFailure("a", 0);
  limiter.recordFailure("b", 0);
  limiter.recordFailure("c", 0);
  // 最早的来源被淘汰，新来源仍被记录。
  assert.equal(limiter.isBlocked("a", 1), false);
  assert.equal(limiter.isBlocked("c", 1), true);
});

test("管理台 API 连续认证失败返回 429，页面带安全响应头", async (t) => {
  const route = createAdminRoute({
    config: { adminToken: "admin-secret" } as never,
    store: { list: () => [] } as never,
    connections: { size: 0, list: () => [] } as never,
    router: { streamCount: 0, pendingRequestCount: 0 } as never,
    analyticsQuery: {} as never,
    startedAt: new Date(),
    authFailureLimiter: new AdminAuthFailureLimiter(2, 60_000, 10),
  });
  const server = http.createServer((request, response) => {
    void route(request, response).then((handled) => {
      if (!handled) {
        response.statusCode = 404;
        response.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  assert.equal((await fetch(`${base}/admin/api/summary`)).status, 401);
  assert.equal((await fetch(`${base}/admin/api/summary`)).status, 401);
  const blocked = await fetch(`${base}/admin/api/summary`, {
    headers: { authorization: "Bearer admin-secret" },
  });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get("retry-after"));
  assert.equal(blocked.headers.get("x-content-type-options"), "nosniff");

  const page = await fetch(`${base}/admin/login`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  assert.equal(page.headers.get("referrer-policy"), "no-referrer");
  assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
});
