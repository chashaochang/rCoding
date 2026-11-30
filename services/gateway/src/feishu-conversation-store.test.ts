import assert from "node:assert/strict";
import test from "node:test";
import {
  FEISHU_CONVERSATION_MAPPING_LIMIT,
  FeishuConversationStore,
  feishuConversationKey,
} from "./feishu-conversation-store.js";

test("私聊和群聊映射键稳定且不包含完整外部 ID", () => {
  const privateKey = feishuConversationKey("channel-1", "p2p", "ou-secret-user");
  const groupKey = feishuConversationKey("channel-1", "group", "oc-secret-chat");
  assert.equal(privateKey, feishuConversationKey("channel-1", "p2p", "ou-secret-user"));
  assert.notEqual(privateKey, groupKey);
  assert.doesNotMatch(privateKey, /ou-secret-user/);
  assert.doesNotMatch(groupKey, /oc-secret-chat/);
});

test("映射最多 1000 项，仅清理 90 天未使用且可回收的记录", () => {
  const now = Date.parse("2026-08-28T00:00:00.000Z");
  const old = new Date(now - 91 * 24 * 60 * 60 * 1_000).toISOString();
  const store = new FeishuConversationStore([], {
    now: () => now,
    canEvict: (mapping) => mapping.sessionId === "session-evictable",
  });
  for (let index = 0; index < FEISHU_CONVERSATION_MAPPING_LIMIT; index += 1) {
    store.upsert({
      key: `key-${index}`,
      channelId: "channel-1",
      chatType: "p2p",
      sessionId: index === 0 ? "session-evictable" : `session-${index}`,
      createdAt: old,
      lastUsedAt: old,
    });
  }

  store.upsert({
    key: "key-new",
    channelId: "channel-1",
    chatType: "group",
    sessionId: "session-new",
  });
  assert.equal(store.size, FEISHU_CONVERSATION_MAPPING_LIMIT);
  assert.equal(store.get("key-0"), undefined);
  assert.equal(store.get("key-new")?.sessionId, "session-new");
});

test("没有安全清理候选时拒绝突破映射容量", () => {
  const store = new FeishuConversationStore([], {
    maxMappings: 1,
    canEvict: () => false,
  });
  store.upsert({
    key: "key-1",
    channelId: "channel-1",
    chatType: "p2p",
    sessionId: "session-1",
  });
  assert.throws(
    () => store.upsert({
      key: "key-2",
      channelId: "channel-1",
      chatType: "p2p",
      sessionId: "session-2",
    }),
    /feishu_conversation_mapping_limit_reached/,
  );
});

