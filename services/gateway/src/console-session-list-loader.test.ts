import assert from "node:assert/strict";
import test from "node:test";
import { createConsoleSessionListLoader } from "./console-assets/console-session-list-loader.js";
import { createConsoleSessionPaginationState, beginConsoleSessionPageRequest, applyConsoleSessionPage, failConsoleSessionPage, resetConsoleSessionPagination } from "./console-assets/console-session-pagination.js";

function fixture(count = 451) {
  const pagination = createConsoleSessionPaginationState();
  const calls: any[] = [];
  let failure = false;
  const load = createConsoleSessionListLoader({ pagination,
    yieldToBrowser: async () => {},
    onError: () => ({ error: new Error("invalid cursor") }),
    loadPage: async (visibility: string, options: any) => {
      const request = beginConsoleSessionPageRequest(pagination, visibility, options);
      calls.push(request);
      if (failure) { failConsoleSessionPage(pagination, request, "offline"); return { applied: true, error: "offline" }; }
      const offset = Number(request.cursor || 0);
      const items = Array.from({ length: Math.min(request.limit, count - offset) }, (_, i) => ({ id: `${visibility}-${offset + i}` }));
      const hasMore = offset + items.length < count;
      return { applied: applyConsoleSessionPage(pagination, request, { items, hasMore, nextCursor: hasMore ? String(offset + items.length) : null }) };
    },
  });
  return { pagination, calls, load, fail: (value: boolean) => { failure = value; } };
}

test("列表自动加载全部，单批200，active/hidden独立且重复调用复用任务", async () => {
  const f = fixture();
  const first = f.load("active", { reset: true });
  assert.equal(first, f.load("active", { reset: true }));
  await Promise.all([first, f.load("hidden", { reset: true })]);
  assert.equal(f.pagination.active.items.length, 451);
  assert.equal(f.pagination.hidden.items.length, 451);
  assert.equal(f.calls.length, 6);
  assert.ok(f.calls.every((r) => r.limit === 200));
});

test("失败停止并可重试，搜索换代阻止旧任务继续请求", async () => {
  const f = fixture(); f.fail(true);
  await f.load("active", { reset: true });
  assert.equal(f.calls.length, 1);
  f.fail(false); await f.load("active");
  assert.equal(f.pagination.active.items.length, 451);
  const g = fixture(); const task = g.load("active", { reset: true });
  resetConsoleSessionPagination(g.pagination, "new");
  await task;
  assert.equal(g.calls.length, 1);
  await g.load("active", { reset: true });
  assert.equal(g.pagination.active.items.length, 451);
});

test("无效或循环游标有界停止，不死循环", async () => {
  for (const cursor of [null, "same"]) {
    const pagination = createConsoleSessionPaginationState(); let calls = 0;
    const load = createConsoleSessionListLoader({ pagination, yieldToBrowser: async () => {},
      loadPage: async () => { calls++; Object.assign(pagination.active, { initialized: true, hasMore: true, nextCursor: cursor }); return { applied: true }; },
      onError: () => ({ error: "invalid" }),
    });
    assert.equal((await load("active", { reset: true })).error, "invalid");
    assert.ok(calls <= 2);
  }
});

test("10000条列表全量无截断，50批顺序读取", async () => {
  const f = fixture(10000); const start = performance.now();
  await f.load("active", { reset: true });
  assert.equal(f.pagination.active.items.length, 10000);
  assert.equal(f.calls.length, 50);
  console.log(`10000会话合并耗时 ${(performance.now() - start).toFixed(1)}ms（不含DOM/网络）`);
});
