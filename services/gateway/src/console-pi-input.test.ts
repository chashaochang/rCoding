import assert from "node:assert/strict";
import test from "node:test";
import { sessionMessageViews } from "./console-assets/console-utils.js";

test("Console 直接插话回执不显示排队，旧 followUp 历史仍可回放", () => {
  const view = (mode: string) => sessionMessageViews([{ type: "session-output", timestamp: "",
    payload: { eventType: "pi-agent/inputStatus", jsonPayload: { inputId: "one", turnId: "turn", status: "queued", mode } } }])[0];
  assert.equal(view("steer").text, "插话已提交");
  assert.equal(view("followUp").text, "输入已排队");
});

test("Console Pi 工具快照和思考回放保持单卡且失败不显示零退出码", () => {
  const toolEvents = ["inProgress", "failed"].map((status, i) => ({ type: "session-output", timestamp: String(i),
    payload: { eventType: "pi-agent/toolSnapshot", jsonPayload: { itemId: "tool", turnId: "turn", toolName: "bash", command: "exit 7", status, output: i ? "AB" : "A" } } }));
  const views = sessionMessageViews(toolEvents);
  assert.equal(views.length, 1);
  assert.equal(views[0].tone, "danger");
  assert.equal(views[0].details.find((d: any) => d.title === "输出").body, "AB");
  assert.equal(views[0].details.find((d: any) => d.title === "退出码").body, "未知");
  const thoughts = sessionMessageViews(["A", "B"].map((chunk, i) => ({ type: "session-output", timestamp: String(i),
    payload: { eventType: "item/reasoning/textDelta", chunk, jsonPayload: { itemId: "m", turnId: "turn" } } })));
  assert.equal(thoughts.length, 1); assert.equal(thoughts[0].text, "AB");
});

test("Console Pi 历史补丁引用保留会话身份，不在回放时加载正文", () => {
  const views = sessionMessageViews([{ type: 'session-output', sessionId: 'session-a', timestamp: '', payload: {
    eventType: 'pi-agent/toolSnapshot', jsonPayload: { itemId: 'e', turnId: 't', toolName: 'edit', status: 'completed',
      fileChanged: true, diffTruncated: true, diffContent: { contentRef: 'ref', totalBytes: 80000, retainedBytes: 80000, omittedBytes: 0 } },
  } }]);
  assert.equal(views[0].sessionId, 'session-a');
  assert.equal(views[0].details.find((d: any) => d.title === '历史补丁').agentContent.contentRef, 'ref');
});

test('Console Pi 输入回放保留附件和引用，不内联图像base64', () => {
  const views = sessionMessageViews([{ type: 'session-user-input', sessionId: 's', timestamp: '', payload: {
    prompt: 'image', attachments: [{ id: 'a', kind: 'image', originalName: 'synthetic.png', mimeType: 'image/png', size: 68,
      relativePath: '.rcodex/attachments/s/synthetic.png', absolutePath: '/synthetic/synthetic.png' }],
    workspaceFileRefs: [{ name: 'r.txt', path: 'r.txt', size: 1, modifiedAt: '' }],
  } }]);
  assert.equal(views[0].attachments[0].name, 'synthetic.png');
  assert.equal(views[0].workspaceFileRefs[0].path, 'r.txt');
  assert.ok(!JSON.stringify(views).includes('base64'));
});

test("Console Pi 输入状态按标识替换，同文不同标识保留", () => {
  const events = ["queued", "sent"].map((status, i) => ({ type: "session-output", timestamp: `2026-10-27T00:00:0${i}Z`,
    payload: { eventType: "pi-agent/inputStatus", jsonPayload: { inputId: "input-1", turnId: "turn-1", status } } }));
  const views = sessionMessageViews(events);
  assert.equal(views.length, 1);
  assert.equal(views[0].text, "输入已送入模型");
  const users = sessionMessageViews(["a", "b", "b"].map((id, i) => ({ type: "session-user-input", timestamp: `2026-10-27T00:00:0${i}Z`,
    payload: { prompt: "继续", clientUserMessageId: id } })));
  assert.equal(users.length, 2);
});
