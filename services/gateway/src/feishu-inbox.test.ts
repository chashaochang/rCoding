import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FeishuInbox } from "./feishu-inbox.js";
import { GatewayPersistence } from "./persistence.js";

function input(index: number, conversationKey = "conversation-1") {
  return {
    channelId: "channel-1",
    messageId: `message-${index}`,
    conversationKey,
    chatId: "chat-1",
    chatType: "p2p" as const,
    senderOpenId: "ou-user",
    text: `消息 ${index}`,
    receivedAt: "2026-08-28T00:00:00.000Z",
  };
}

test("每个飞书会话最多排队 5 条且重复消息不重复入队", () => {
  const inbox = new FeishuInbox();
  for (let index = 0; index < 5; index += 1) {
    assert.equal(inbox.enqueue(input(index)).status, "accepted");
  }
  assert.equal(inbox.enqueue(input(5)).status, "conversation_full");
  assert.equal(inbox.enqueue(input(0)).status, "duplicate");
  assert.equal(inbox.size, 5);
});

test("全局 Inbox 最多 100 条，交给 SessionManager 后立即删除正文", () => {
  const inbox = new FeishuInbox();
  for (let index = 0; index < 100; index += 1) {
    const result = inbox.enqueue(input(index, `conversation-${index}`));
    assert.equal(result.status, "accepted");
  }
  assert.equal(inbox.enqueue(input(101, "conversation-overflow")).status, "global_full");
  const first = inbox.peekNext();
  assert.ok(first);
  inbox.markHandedOff(first.id);
  assert.equal(inbox.size, 99);
  assert.equal(inbox.enqueue(input(0, "conversation-0")).status, "duplicate");
});

test("Inbox 和去重收据使用 0600 持久化并可恢复", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-feishu-inbox-"));
  try {
    const persistence = new GatewayPersistence(directory);
    const inbox = new FeishuInbox(
      persistence.loadFeishuInbox(),
      { onChange: (snapshot) => persistence.saveFeishuInbox(snapshot) },
    );
    inbox.enqueue(input(1));

    const filePath = path.join(directory, "feishu-inbox.json");
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
    const restored = new FeishuInbox(persistence.loadFeishuInbox());
    assert.equal(restored.size, 1);
    assert.equal(restored.enqueue(input(1)).status, "duplicate");
    assert.doesNotMatch(fs.readFileSync(filePath, "utf8"), /message-1/);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

