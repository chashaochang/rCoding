import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  FeishuApprovalShortCodeStore,
  LazyFeishuApprovalTokenService,
  FeishuApprovalTokenService,
} from "./feishu-approval-token.js";
import { GatewayPersistence } from "./persistence.js";

const CONTEXT = {
  channelId: "channel-1",
  adminOpenId: "ou-admin",
  adminChatId: "chat-admin",
  sessionId: "session-1",
  approvalId: "approval-1",
  decision: "accept" as const,
};

test("HMAC 令牌绑定管理员、私聊、会话、授权、决策和 10 分钟过期时间", () => {
  let now = Date.parse("2026-08-28T00:00:00.000Z");
  const tokens = new FeishuApprovalTokenService(Buffer.alloc(32, 7), {
    now: () => now,
    createNonce: () => "nonce-1",
  });
  const token = tokens.sign(CONTEXT);

  assert.deepEqual(tokens.verify(token, {
    channelId: "channel-1",
    adminOpenId: "ou-admin",
    adminChatId: "chat-admin",
  }), CONTEXT);
  assert.equal(tokens.verify(token, {
    channelId: "channel-1",
    adminOpenId: "ou-other",
    adminChatId: "chat-admin",
  }), undefined);
  assert.equal(tokens.verify(`${token}x`, {
    channelId: "channel-1",
    adminOpenId: "ou-admin",
    adminChatId: "chat-admin",
  }), undefined);

  now += 10 * 60 * 1_000 + 1;
  assert.equal(tokens.verify(token, {
    channelId: "channel-1",
    adminOpenId: "ou-admin",
    adminChatId: "chat-admin",
  }), undefined);
});

test("授权 HMAC 密钥使用 0600 持久化并在重启后复用", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-feishu-secret-"));
  try {
    const persistence = new GatewayPersistence(directory);
    const first = persistence.loadOrCreateFeishuApprovalSecret();
    const second = new GatewayPersistence(directory).loadOrCreateFeishuApprovalSecret();
    assert.equal(first.equals(second), true);
    assert.equal(first.length, 32);
    assert.equal(
      fs.statSync(path.join(directory, "feishu-approval-secret.json")).mode & 0o777,
      0o600,
    );
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("飞书授权令牌首次实际使用时才加载持久化密钥", () => {
  let loadCount = 0;
  const tokens = new LazyFeishuApprovalTokenService(() => {
    loadCount += 1;
    return Buffer.alloc(32, 5);
  }, {
    now: () => Date.parse("2026-08-28T00:00:00.000Z"),
    createNonce: () => "nonce-lazy",
  });

  assert.equal(loadCount, 0);
  const token = tokens.sign(CONTEXT);
  assert.equal(loadCount, 1);
  assert.deepEqual(tokens.verify(token, {
    channelId: CONTEXT.channelId,
    adminOpenId: CONTEXT.adminOpenId,
    adminChatId: CONTEXT.adminChatId,
  }), CONTEXT);
  assert.equal(loadCount, 1);
});

test("一次性文本短码只允许匹配管理员消费且最多 1000 个", () => {
  let sequence = 0;
  const store = new FeishuApprovalShortCodeStore({
    createCode: () => `C${String(++sequence).padStart(7, "0")}`,
  });
  const entry = store.create(CONTEXT);
  assert.equal(store.consume(entry.code, {
    channelId: "channel-1",
    adminOpenId: "ou-other",
    adminChatId: "chat-admin",
  }), undefined);
  assert.deepEqual(store.consume(entry.code, {
    channelId: "channel-1",
    adminOpenId: "ou-admin",
    adminChatId: "chat-admin",
  }), CONTEXT);
  assert.equal(store.consume(entry.code, {
    channelId: "channel-1",
    adminOpenId: "ou-admin",
    adminChatId: "chat-admin",
  }), undefined);

  for (let index = 0; index < 1_001; index += 1) {
    store.create({ ...CONTEXT, approvalId: `approval-${index + 2}` });
  }
  assert.equal(store.size, 1_000);
});
