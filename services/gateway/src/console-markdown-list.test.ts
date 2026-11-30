import assert from "node:assert/strict";
import { test } from "node:test";
import { scanMarkdownListBlock } from "./console-assets/console-markdown-list.js";

test("Console Markdown 连续有序列表返回单个递增列表块", () => {
  assert.deepEqual(
    scanMarkdownListBlock(
      ["1. 第一项", "2. 第二项", "3. 第三项", "后续段落"],
      0,
    ),
    {
      ordered: true,
      start: 1,
      items: ["第一项", "第二项", "第三项"],
      nextIndex: 3,
    },
  );
});

test("Console Markdown 有序列表跨空行保持同一个列表块", () => {
  assert.deepEqual(
    scanMarkdownListBlock(
      ["1. 第一项", "", "2. 第二项", "", "", "3. 第三项", "后续段落"],
      0,
    ),
    {
      ordered: true,
      start: 1,
      items: ["第一项", "第二项", "第三项"],
      nextIndex: 6,
    },
  );
});

test("Console Markdown 常见重复 1 标记仍保留全部列表项", () => {
  assert.deepEqual(
    scanMarkdownListBlock(["1. 第一项", "", "1. 第二项", "", "1. 第三项"], 0),
    {
      ordered: true,
      start: 1,
      items: ["第一项", "第二项", "第三项"],
      nextIndex: 5,
    },
  );
});

test("Console Markdown 有序列表保留非 1 起始序号", () => {
  assert.deepEqual(scanMarkdownListBlock(["4. 第四项", "5. 第五项"], 0), {
    ordered: true,
    start: 4,
    items: ["第四项", "第五项"],
    nextIndex: 2,
  });
});

test("Console Markdown 空行后的普通段落不会被列表吞入", () => {
  assert.deepEqual(
    scanMarkdownListBlock(["1. 第一项", "", "普通段落", "2. 独立列表"], 0),
    {
      ordered: true,
      start: 1,
      items: ["第一项"],
      nextIndex: 1,
    },
  );
});

test("Console Markdown 不跨空行合并不同类型列表", () => {
  assert.deepEqual(scanMarkdownListBlock(["1. 有序项", "", "- 无序项"], 0), {
    ordered: true,
    start: 1,
    items: ["有序项"],
    nextIndex: 1,
  });
  assert.deepEqual(scanMarkdownListBlock(["- [ ] 待处理", "", "* [x] 已完成"], 0), {
    ordered: false,
    start: null,
    items: ["[ ] 待处理", "[x] 已完成"],
    nextIndex: 3,
  });
});

test("Console Markdown 非列表行不生成列表块", () => {
  assert.equal(scanMarkdownListBlock(["普通段落"], 0), null);
});

test("Console Markdown 有界处理 1000 项空行列表", () => {
  const lines = Array.from({ length: 1000 }, (_, index) => [
    `${index + 1}. 项目 ${index + 1}`,
    "",
  ]).flat();
  const result = scanMarkdownListBlock(lines, 0);

  assert.equal(result?.items.length, 1000);
  assert.equal(result?.items.at(-1), "项目 1000");
  assert.equal(result?.nextIndex, lines.length - 1);
});
