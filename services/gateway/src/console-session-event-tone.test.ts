import assert from "node:assert/strict";
import { test } from "node:test";
import { sessionEventStatus, sessionEventTone } from "./console-assets/console-session-event-tone.js";
import { sessionMessageCategory, sessionMessageView } from "./console-assets/console-utils.js";
import { agentTimelineItemView } from "./console-assets/console-agent-timeline.js";

function commandView(command: string, exitCode: number | null = 0) {
  return sessionMessageView({
    type: "session-output", timestamp: "2026-10-30T02:00:00Z",
    payload: { eventType: "item/completed", jsonPayload: { item: {
      id: "command", type: "commandExecution", command, exitCode, aggregatedOutput: "ok",
    } } },
  });
}

function tone(view: any) { return sessionEventTone(view, sessionMessageCategory(view)); }

test("Git、网络、普通命令保留共同筛选类别并使用不同色标", () => {
  for (const [command, expected] of [
    ["/bin/bash -lc 'git status --short'", "git"],
    ["curl --head https://example.com", "shell"],
    ["npm test", "command"],
  ]) {
    const view = commandView(command);
    assert.equal(sessionMessageCategory(view), "command");
    assert.equal(tone(view), expected);
  }
});

test("普通命令非零返回码使用error，零或未知不推断失败", () => {
  for (const exitCode of [1, -1, 2, 128]) {
    const view = commandView("npm test", exitCode);
    assert.equal(tone(view), "error");
    assert.deepEqual(sessionEventStatus(view), { tone: "error", exitCode });
    assert.equal(view.details.find((detail: any) => detail.title === "退出码")?.body, String(exitCode));
  }
  for (const exitCode of [0, null]) assert.equal(tone(commandView("npm test", exitCode)), "command");
});

test("简单搜索未匹配和diff差异码1为warning，不泛化所有码1或组合命令", () => {
  for (const command of ["rg missing", "grep missing file.txt", "diff before after", "git diff --exit-code", "git diff --quiet"]) {
    assert.equal(tone(commandView(command, 1)), "warning", command);
    assert.equal(tone(commandView(command, 2)), "error", command);
  }
  for (const command of ["npm test", "curl https://example.com", "git status", "rg x && npm test", "rg x; false", "rg x | bash", "echo 'grep x'", "rg $(false)", "rg x\nfalse"]) {
    assert.equal(tone(commandView(command, 1)), "error", command);
  }
});

test("协议工具类型决定颜色而不是显示名称或正文关键词", () => {
  for (const [toolType, expected] of [
    ["read", "file"], ["write", "file"], ["edit", "file"], ["file-change", "file"],
    ["search", "search"], ["fetch", "shell"], ["subagent", "subagent"],
    ["hook", "command"], ["unknown", "command"],
  ]) {
    const view = agentTimelineItemView({ itemId: toolType, kind: "tool-call", name: "错误工具 Git Curl",
      status: "completed", detail: { type: toolType, content: "error warning".repeat(10000) } });
    assert.equal(tone(view), expected, toolType);
    assert.equal(tone({ ...view, eventStatus: "failed" }), "error");
    assert.equal(tone({ ...view, eventStatus: "cancelled" }), "warning");
  }
  assert.equal(tone(agentTimelineItemView({ itemId: "thinking", kind: "reasoning", text: "error 只是关键词", status: "streaming" })), "reasoning");
});

test("失败、取消、显式警告与授权各自保留语义", () => {
  assert.equal(tone({ kind: "event", label: "授权申请", tone: "warning" }), "approval");
  assert.equal(tone(agentTimelineItemView({ itemId: "notice", kind: "notification", level: "warning", message: "请检查配置" })), "warning");
  for (const status of ["cancelled", "interrupted"]) {
    assert.equal(tone({ kind: "event", eventStatus: status, exitCode: 130 }), "warning");
  }
  assert.equal(tone({ kind: "event", sessionStatus: "failed" }), "error");
  assert.equal(tone({ kind: "event", eventStatus: "unknown", sessionStatus: "failed" }), "error");
  assert.equal(tone({ kind: "event", eventStatus: "unknown", compactionStatus: "cancelled" }), "warning");
  assert.equal(tone({ kind: "event", sessionStatus: "completed" }), "event");
  assert.equal(tone({ kind: "event", label: "错误排查", text: "warning error" }), "event");
  assert.equal(tone({ kind: "error", eventStatus: "cancelled" }), "error");
});

test("底层warning、error与Gateway错误都保留状态及详情", () => {
  for (const eventType of ["warning", "error", "error/retry-exhausted"]) {
    const view = sessionMessageView({ type: "session-output", timestamp: "2026-10-30T02:00:00Z",
      payload: { eventType, chunk: "检查请求状态", jsonPayload: { error: { message: "请求失败" } } } });
    assert.equal(tone(view), eventType === "warning" ? "warning" : "error");
  }
  for (const view of [
    sessionMessageView({ type: "error", payload: { message: "执行失败" } }),
    agentTimelineItemView({ itemId: "native-error", kind: "error", message: "执行失败" }),
  ]) assert.equal(tone(view), "error");
});

test("类型分类不扫描详情正文且长命令不进入语义解析", () => {
  const view = { kind: "event", eventType: "tool-call", toolType: "search",
    get details() { throw new Error("不应读取详情"); }, get text() { throw new Error("不应读取正文"); } };
  assert.equal(sessionEventTone(view, "command"), "search");
  assert.equal(sessionEventTone({ toolType: "shell", command: "rg " + "x".repeat(10000), exitCode: 1 }, "command"), "error");
});
