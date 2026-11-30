import assert from "node:assert/strict";
import test from "node:test";
import { createConsoleSubagentStopController } from "./console-assets/console-subagent-stop.js";
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

test("Console批量停止冻结点击目标，取消不请求，终态不由前端伪造", async () => {
  let accept: (value: boolean) => void = () => {};
  let targets = [{ threadId: "a" }];
  const posts: unknown[] = [];
  const controller = createConsoleSubagentStopController({
    requestJson: async (_path: string, options: any) => {
      if (options?.method === "POST") {
        posts.push(JSON.parse(options.body));
        return { results: [{ threadId: "a", status: "requested" }] };
      }
      return { targets: targets.map((item) => ({ ...item })) };
    },
    confirmAction: () => new Promise<boolean>((resolve) => { accept = resolve; }),
    notify: () => {}, render: () => {}, t: (value: string) => value,
  });
  try {
    controller.sync("session", [{ threadId: "a", status: "running" }]); await tick();
    const cancelled = controller.stop(controller.readyIds());
    assert.equal(controller.status("a"), "pending");
    accept(false); await cancelled;
    assert.equal(posts.length, 0);
    const stopped = controller.stop(controller.readyIds());
    targets = [{ threadId: "a" }, { threadId: "new" }];
    controller.sync("session", targets.map((item) => ({ ...item, status: "running" })));
    await tick(); accept(true); await stopped;
    assert.deepEqual(posts, [{ threadIds: ["a"] }]);
    assert.equal(controller.status("new"), "ready");
    controller.sync("session", [{ threadId: "a", status: "interrupted" }]);
    assert.equal(controller.status("a"), null);
  } finally { controller.sync("", []); }
});

test("Console确认期间切换会话不发送旧会话停止请求", async () => {
  let accept: (value: boolean) => void = () => {};
  let posts = 0;
  const controller = createConsoleSubagentStopController({
    requestJson: async (_path: string, options: any) => { if (options?.method === "POST") posts++; return { targets: [{ threadId: "a" }] }; },
    confirmAction: () => new Promise<boolean>((resolve) => { accept = resolve; }),
    notify: () => {}, render: () => {}, t: (value: string) => value,
  });
  try {
    controller.sync("old", [{ threadId: "a", status: "running" }]); await tick();
    const pending = controller.stop(["a"]);
    controller.sync("new", [{ threadId: "a", status: "running" }]); await tick();
    controller.sync("old", [{ threadId: "a", status: "running" }]); await tick();
    accept(true); await pending;
    assert.equal(posts, 0);
  } finally { controller.sync("", []); }
});
