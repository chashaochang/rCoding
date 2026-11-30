import assert from "node:assert/strict";
import test from "node:test";
import {
  applyConsolePaginatedSessionUpdates,
  applyConsoleSessionPage,
  beginConsoleSessionPageRequest,
  consoleSessionPageUrl,
  createConsoleSessionPaginationState,
  failConsoleSessionPage,
  projectConsolePaginatedSessions,
  removeConsolePaginatedSession,
  resetConsoleSessionPagination,
} from "./console-assets/console-session-pagination.js";

function summary(totalCount = 0) {
  return {
    totalCount,
    waitingApprovalCount: 0,
    runningCount: 0,
    resumableCount: 0,
    historyOnlyCount: totalCount,
    assistantCount: 0,
    developmentCount: totalCount,
  };
}

test("后台重取多页时保留可见旧页，最后一页才提交完整快照和期间的增量", () => {
  const state = createConsoleSessionPaginationState();
  const initial = beginConsoleSessionPageRequest(state, "active", {reset: true});
  applyConsoleSessionPage(state, initial, {items: [{id:"a"}, {id:"b"}, {id:"old"}], hasMore:false});
  const previous = state.active.items;
  const first = beginConsoleSessionPageRequest(state, "active", {reset:true});
  applyConsoleSessionPage(state, first, {items:[{id:"a"}], nextCursor:"2", hasMore:true});
  assert.equal(state.active.items, previous);
  applyConsolePaginatedSessionUpdates(state, [{id:"b",hiddenAt:"2026-11-20T00:00:00Z"}, {id:"live"}]);
  const second = beginConsoleSessionPageRequest(state, "active");
  applyConsoleSessionPage(state, second, {items:[{id:"b"},{id:"new"}],hasMore:false});
  assert.deepEqual(state.active.items.map(s => s.id).sort(), ["a","live","new"]);
  assert.deepEqual(state.hidden.items.map(s => s.id), ["b"]);
});

test("部分刷新失败可从头重试；切换搜索不会保留上一份后台快照", () => {
  const state = createConsoleSessionPaginationState();
  const load = (reset, payload) => applyConsoleSessionPage(state, beginConsoleSessionPageRequest(state, "active", {reset}), payload);
  load(true, {items:[{id:"old"}],hasMore:false});
  load(true, {items:[{id:"partial"}],nextCursor:"more",hasMore:true});
  failConsoleSessionPage(state, beginConsoleSessionPageRequest(state, "active"), new Error("network"));
  assert.deepEqual(state.active.items.map(s => s.id), ["old"]);
  assert.equal(state.active.reloadAll, true);
  resetConsoleSessionPagination(state, "different");
  load(true, {items:[{id:"different"}],nextCursor:"more",hasMore:true});
  assert.deepEqual(state.active.items.map(s => s.id), ["different"]);
});

test("Console 会话分页首批替换并线性合并后续页", () => {
  const state = createConsoleSessionPaginationState();
  const first = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(first);
  assert.equal(applyConsoleSessionPage(state, first, {
    items: [
      { id: "a", status: "completed" },
      {
        id: "b",
        status: "completed",
        lastUpdatedAt: "2026-09-27T01:00:00.000Z",
        lastTurnFinishedAt: "2026-09-27T01:00:00.000Z",
      },
    ],
    nextCursor: "cursor-2",
    hasMore: true,
    summary: summary(3),
  }), true);

  const next = beginConsoleSessionPageRequest(state, "active");
  assert.ok(next);
  assert.equal(applyConsoleSessionPage(state, next, {
    items: [
      {
        id: "b",
        status: "running",
        activeTurnId: "turn-new",
        lastUpdatedAt: "2026-09-27T01:00:01.000Z",
        lastTurnStartedAt: "2026-09-27T01:00:01.000Z",
      },
      { id: "c", status: "completed" },
    ],
    nextCursor: null,
    hasMore: false,
    summary: summary(3),
  }), true);

  assert.deepEqual(state.active.items.map((item) => item.id), ["a", "b", "c"]);
  assert.equal(state.active.items[1]?.status, "running");
  assert.equal(state.active.hasMore, false);
  assert.equal(beginConsoleSessionPageRequest(state, "active"), null);
});

test("Console 分页和实时增量不能用旧运行态覆盖终态", () => {
  const state = createConsoleSessionPaginationState();
  const first = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(first);
  applyConsoleSessionPage(state, first, {
    items: [{
      id: "session-a",
      status: "running",
      activeTurnId: "turn-old",
      lastUpdatedAt: "2026-09-27T01:00:01.000Z",
      lastTurnStartedAt: "2026-09-27T01:00:00.000Z",
    }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });

  applyConsolePaginatedSessionUpdates(state, [{
    id: "session-a",
    status: "completed",
    activeTurnId: null,
    lastUpdatedAt: "2026-09-27T01:00:02.000Z",
    lastTurnFinishedAt: "2026-09-27T01:00:02.000Z",
  }]);
  assert.equal(state.active.items[0]?.status, "completed");

  const staleReset = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(staleReset);
  applyConsoleSessionPage(state, staleReset, {
    items: [{
      id: "session-a",
      status: "running",
      activeTurnId: "turn-old",
      lastUpdatedAt: "2026-09-27T01:00:01.000Z",
      lastTurnStartedAt: "2026-09-27T01:00:00.000Z",
    }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });

  assert.equal(state.active.items[0]?.status, "completed");
  const projected = projectConsolePaginatedSessions(state, [{
    id: "session-a",
    status: "running",
    activeTurnId: "turn-old",
    lastUpdatedAt: "2026-09-27T01:00:01.000Z",
  }]);
  assert.equal(projected[0]?.status, "completed");
});

test("Console 活动与隐藏分页槽独立单飞", () => {
  const state = createConsoleSessionPaginationState();
  const active = beginConsoleSessionPageRequest(state, "active", { reset: true });
  const hidden = beginConsoleSessionPageRequest(state, "hidden", { reset: true });

  assert.ok(active);
  assert.ok(hidden);
  assert.equal(beginConsoleSessionPageRequest(state, "active"), null);
  assert.match(consoleSessionPageUrl(active), /visibility=active/);
  assert.match(consoleSessionPageUrl(hidden), /visibility=hidden/);
  assert.match(consoleSessionPageUrl(active), /limit=50/);
});

test("Console 搜索重置使旧分页响应失效", () => {
  const state = createConsoleSessionPaginationState();
  const oldRequest = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(oldRequest);

  resetConsoleSessionPagination(state, "  GPT-5.6  ");
  const nextRequest = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(nextRequest);
  assert.equal(applyConsoleSessionPage(state, oldRequest, {
    items: [{ id: "stale" }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  }), false);
  assert.match(consoleSessionPageUrl(nextRequest), /search=GPT-5.6/);
  assert.deepEqual(state.active.items, []);
});

test("Console 搜索重置保留已加载项且删除同步两个分页槽", () => {
  const state = createConsoleSessionPaginationState();
  state.active.items = [{ id: "active" }, { id: "remove" }];
  state.hidden.items = [{ id: "remove", hiddenAt: "2026-08-26T00:00:00Z" }];

  resetConsoleSessionPagination(state, "新闻");
  assert.equal(state.active.initialized, false);
  assert.equal(state.hidden.initialized, false);
  assert.equal(removeConsolePaginatedSession(state, "remove"), true);
  assert.deepEqual(state.active.items.map((item) => item.id), ["active"]);
  assert.deepEqual(state.hidden.items, []);
  assert.equal(removeConsolePaginatedSession(state, "missing"), false);
});

test("Console 分页失败保留旧结果并允许重试", () => {
  const state = createConsoleSessionPaginationState();
  const first = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(first);
  applyConsoleSessionPage(state, first, {
    items: [{ id: "existing" }],
    nextCursor: "next",
    hasMore: true,
    summary: summary(2),
  });
  const request = beginConsoleSessionPageRequest(state, "active", { reset: true });
  assert.ok(request);
  assert.equal(failConsoleSessionPage(state, request, new Error("network")), true);
  assert.deepEqual(state.active.items.map((item) => item.id), ["existing"]);
  assert.equal(state.active.error, "network");
  assert.ok(beginConsoleSessionPageRequest(state, "active", { reset: true }));
});

test("Console 实时更新迁移活动与隐藏会话并标记未知会话对账", () => {
  const state = createConsoleSessionPaginationState();
  const active = beginConsoleSessionPageRequest(state, "active", { reset: true });
  const hidden = beginConsoleSessionPageRequest(state, "hidden", { reset: true });
  assert.ok(active);
  assert.ok(hidden);
  applyConsoleSessionPage(state, active, {
    items: [{ id: "a", title: "Active" }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });
  applyConsoleSessionPage(state, hidden, {
    items: [{ id: "h", title: "Hidden", hiddenAt: "2026-08-26T00:00:00Z" }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });

  const known = applyConsolePaginatedSessionUpdates(state, [{
    id: "a",
    hiddenAt: "2026-08-26T01:00:00Z",
  }]);
  assert.equal(known.requiresRefresh, true);
  assert.deepEqual(state.active.items.map((item) => item.id), []);
  assert.deepEqual(state.hidden.items.map((item) => item.id), ["a", "h"]);

  const unknown = applyConsolePaginatedSessionUpdates(state, [{
    id: "new",
    title: "New",
  }]);
  assert.equal(unknown.requiresRefresh, true);
  assert.deepEqual(state.active.items.map((item) => item.id), ["new"]);
});

test("Console 分页投影合并活动、隐藏和所有标签", () => {
  const state = createConsoleSessionPaginationState();
  const active = beginConsoleSessionPageRequest(state, "active", { reset: true });
  const hidden = beginConsoleSessionPageRequest(state, "hidden", { reset: true });
  assert.ok(active);
  assert.ok(hidden);
  applyConsoleSessionPage(state, active, {
    items: [{ id: "a", status: "completed", server: true }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });
  applyConsoleSessionPage(state, hidden, {
    items: [{ id: "h", hiddenAt: "2026-08-26T00:00:00Z" }],
    nextCursor: null,
    hasMore: false,
    summary: summary(1),
  });

  const projected = projectConsolePaginatedSessions(state, [
    { id: "a", local: true },
    { id: "tab-1" },
    { id: "tab-2" },
    { id: "tab-3" },
    { id: "tab-4" },
    { id: "tab-5" },
    { id: "tab-6" },
  ]);

  assert.deepEqual(projected.map((item) => item.id), [
    "a", "h", "tab-1", "tab-2", "tab-3", "tab-4", "tab-5", "tab-6",
  ]);
  assert.deepEqual(projected[0], {
    id: "a",
    status: "completed",
    server: true,
    local: true,
  });
});


test("超过 200 个会话仍可逐页加载，所有标签补充可达", () => {
  const state = createConsoleSessionPaginationState();
  for (let offset = 0; offset < 250; offset += 50) {
    const request = beginConsoleSessionPageRequest(state, "active", { reset: offset === 0 });
    assert.ok(request);
    applyConsoleSessionPage(state, request, {
      items: Array.from({ length: 50 }, (_, i) => ({ id: `session-${offset + i}` })),
      nextCursor: offset < 200 ? `cursor-${offset + 50}` : null,
      hasMore: offset < 200, summary: summary(250),
    });
  }
  const projected = projectConsolePaginatedSessions(state,
    Array.from({ length: 250 }, (_, i) => ({ id: `tab-${i}` })));
  assert.equal(state.active.items.length, 250);
  assert.equal(projected.length, 500);
  assert.ok(projected.some(item => item.id === "session-249"));
  assert.ok(projected.some(item => item.id === "tab-249"));
});
