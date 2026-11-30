import assert from "node:assert/strict";
import test from "node:test";
import {
  captureVisibleMessageAnchor,
  restoreVisibleMessageAnchor,
} from "./console-assets/console-session-scroll-anchor.js";

function mutableRow(messageId: string, top: number, bottom: number) {
  let rect = { top, bottom };
  return {
    dataset: { messageId },
    getBoundingClientRect: () => rect,
    moveTo(nextTop: number, nextBottom: number) {
      rect = { top: nextTop, bottom: nextBottom };
    },
  };
}

function scrollStream(scrollTop = 240) {
  return {
    scrollTop,
    getBoundingClientRect: () => ({ top: 100, bottom: 500 }),
  };
}

test("Console 文件元数据刷新捕获第一条可见消息作为锚点", () => {
  const stream = scrollStream();
  const above = mutableRow("above", 20, 80);
  const firstVisible = mutableRow("first-visible", 120, 210);
  const secondVisible = mutableRow("second-visible", 230, 320);

  assert.deepEqual(
    captureVisibleMessageAnchor(stream, {
      children: [above, firstVisible, secondVisible],
    }),
    {
      preserveVisibleMessageAnchor: true,
      scrollTop: 240,
      messageId: "first-visible",
      offsetTop: 20,
    },
  );
});

test("Console 文件清单增高时按消息偏移补偿且兼容浏览器原生锚定", () => {
  const stream = scrollStream();
  const anchor = mutableRow("anchor", 120, 210);
  const list = { children: [anchor] };
  const snapshot = captureVisibleMessageAnchor(stream, list);

  anchor.moveTo(180, 270);
  assert.equal(restoreVisibleMessageAnchor(stream, list, snapshot), 300);
  assert.equal(stream.scrollTop, 300);

  anchor.moveTo(120, 210);
  assert.equal(restoreVisibleMessageAnchor(stream, list, snapshot), 300);
  assert.equal(stream.scrollTop, 300);
});

test("Console 可视锚点消息消失时回退刷新前绝对位置", () => {
  const stream = scrollStream(360);
  const snapshot = {
    preserveVisibleMessageAnchor: true,
    scrollTop: 240,
    messageId: "removed",
    offsetTop: 20,
  };

  assert.equal(restoreVisibleMessageAnchor(stream, { children: [] }, snapshot), 240);
  assert.equal(stream.scrollTop, 240);
});
