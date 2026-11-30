import assert from "node:assert/strict";
import test from "node:test";
import { FeishuBindingStore } from "./feishu-binding-store.js";

test("绑定码 10 分钟过期、单次消费且最多保留 20 个", () => {
  let now = Date.parse("2026-08-28T00:00:00.000Z");
  let sequence = 0;
  const store = new FeishuBindingStore({
    now: () => now,
    createCode: () => `CODE${String(++sequence).padStart(4, "0")}`,
  });

  const first = store.create("channel-1");
  assert.equal(store.consume(first.code)?.channelId, "channel-1");
  assert.equal(store.consume(first.code), undefined);

  for (let index = 0; index < 21; index += 1) {
    store.create(`channel-${index + 2}`);
  }
  assert.equal(store.size, 20);

  const expiring = store.create("channel-expiring");
  now += 10 * 60 * 1_000 + 1;
  assert.equal(store.consume(expiring.code), undefined);
});

