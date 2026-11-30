import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_CHANGE_PAGE_SIZE,
  SESSION_CHANGE_RENDER_LIMIT,
  createSessionChangesController,
  createSessionChangesWorkbenchState,
  sessionChangesUrl,
  splitChangeFilePath,
  visibleSessionChangeFiles,
} from "./console-assets/console-session-changes.js";

function elementStub() {
  return {
    classList: { toggle() {} },
    setAttribute() {},
    addEventListener() {},
    querySelectorAll() { return []; },
    replaceChildren() {},
    append() {},
    value: "",
    textContent: "",
    disabled: false,
  };
}

test("Console 改动文件工作台使用服务端分页和安全查询参数", () => {
  assert.equal(SESSION_CHANGE_PAGE_SIZE, 50);
  assert.equal(
    sessionChangesUrl("session / 1", {
      cursor: "100",
      query: "src/a b.ts",
      status: "modified",
    }),
    "/sessions/session%20%2F%201/changes?cursor=100&limit=50&query=src%2Fa+b.ts&status=modified",
  );
});

test("Console 改动文件工作台只渲染当前有界页面", () => {
  const files = Array.from({ length: 5_000 }, (_, index) => ({ path: `src/${index}.ts` }));
  assert.equal(visibleSessionChangeFiles(files).length, SESSION_CHANGE_RENDER_LIMIT);
  assert.equal(visibleSessionChangeFiles(files).at(-1)?.path, "src/49.ts");
});

test("Console 改动工作台为每个会话建立独立筛选和 Diff 状态", () => {
  const first = createSessionChangesWorkbenchState();
  const second = createSessionChangesWorkbenchState();
  first.query = "gateway";
  first.diff.mode = "split";
  assert.equal(second.query, "");
  assert.equal(second.diff.mode, "unified");
});

test("Console 改动搜索会取消慢请求并立即使用最新条件", async () => {
  const state = createSessionChangesWorkbenchState();
  state.open = true;
  state.sessionId = "session-1";
  const elements = {
    workbench: elementStub(),
    heading: elementStub(),
    sessionTitle: elementStub(),
    search: elementStub(),
    error: elementStub(),
    summary: elementStub(),
    filters: elementStub(),
    list: elementStub(),
    pageStatus: elementStub(),
    previous: elementStub(),
    next: elementStub(),
  };
  const pending: Array<{
    path: string;
    signal: AbortSignal;
    resolve: (value: unknown) => void;
  }> = [];
  const controller = createSessionChangesController({
    elements,
    getState: () => state,
    getSession: () => ({ id: "session-1", title: "测试会话" }),
    requestJson: (path: string, options: { signal: AbortSignal }) => new Promise((resolve) => {
      pending.push({ path, signal: options.signal, resolve });
    }),
    diffController: { close() {}, render() {}, async open() {} },
    document: { createElement: () => elementStub() },
  });

  controller.render();
  const first = controller.loadPage("0");
  await Promise.resolve();
  state.query = "gateway";
  const second = controller.loadPage("0");
  await Promise.resolve();

  assert.equal(pending.length, 2);
  assert.equal(pending[0].signal.aborted, true);
  assert.match(pending[1].path, /query=gateway/);
  pending[1].resolve({ changes: { files: [], totalCount: 0, cursor: "0" } });
  await second;
  pending[0].resolve({ changes: { files: [], totalCount: 0, cursor: "0" } });
  await first;
});

test("Console 改动文件列表先显示文件名，目录单独弱化显示", () => {
  assert.deepEqual(
    splitChangeFilePath("services/gateway/src/console-assets/console.js"),
    { name: "console.js", directory: "services/gateway/src/console-assets" },
  );
  assert.deepEqual(splitChangeFilePath("README.md"), { name: "README.md", directory: "" });
  assert.deepEqual(splitChangeFilePath("apps\\mobile\\lib\\main.dart"), {
    name: "main.dart",
    directory: "apps/mobile/lib",
  });
  assert.deepEqual(splitChangeFilePath(""), { name: "", directory: "" });
});
