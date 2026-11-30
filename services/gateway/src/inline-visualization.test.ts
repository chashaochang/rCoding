import assert from "node:assert/strict";
import test from "node:test";
import {
  attachInlineVisualizationBlocks,
  parseAssistantContentBlocks,
} from "./inline-visualization.js";

test("内联可视化解析器保留标记所在的正文顺序", () => {
  assert.deepEqual(
    parseAssistantContentBlocks(
      '前文\n\n::codex-inline-vis{file="reports/theme.html"}\n\n后文',
    ),
    [
      { type: "markdown", text: "前文\n\n" },
      {
        type: "inline-visualization",
        file: "reports/theme.html",
        displayName: "theme.html",
      },
      { type: "markdown", text: "\n\n后文" },
    ],
  );
});

test("内联可视化解析器支持多个文件并规范化路径分隔符", () => {
  const blocks = parseAssistantContentBlocks(
    '::codex-inline-vis{file="a\\one.html"}中间::codex-inline-vis{file="b/two.HTML"}',
  );
  assert.deepEqual(blocks, [
    { type: "inline-visualization", file: "a/one.html", displayName: "one.html" },
    { type: "markdown", text: "中间" },
    { type: "inline-visualization", file: "b/two.HTML", displayName: "two.HTML" },
  ]);
});

test("非法或半截可视化标记保持为普通文本", () => {
  for (const value of [
    '::codex-inline-vis{file="../escape.html"}',
    '::codex-inline-vis{file="/tmp/a.html"}',
    '::codex-inline-vis{file="report.svg"}',
    '::codex-inline-vis{file="unfinished.html"',
  ]) {
    assert.deepEqual(parseAssistantContentBlocks(value), [
      { type: "markdown", text: value },
    ]);
  }
});

test("单条消息最多解析四个内联可视化", () => {
  const text = Array.from(
    { length: 5 },
    (_, index) => `::codex-inline-vis{file="${index + 1}.html"}`,
  ).join("\n");
  const blocks = parseAssistantContentBlocks(text);
  assert.equal(
    blocks.filter((block) => block.type === "inline-visualization").length,
    4,
  );
  assert.match(
    blocks.at(-1)?.type === "markdown" ? blocks.at(-1)!.text : "",
    /5\.html/,
  );
});

test("只有包含合法标记的助手消息才附加结构化内容块", () => {
  const plain = { type: "agentMessage", id: "a", text: "普通消息" };
  assert.equal(attachInlineVisualizationBlocks(plain), plain);
  const enriched = attachInlineVisualizationBlocks({
    type: "agentMessage",
    id: "b",
    text: '查看：::codex-inline-vis{file="review.html"}',
  });
  assert.deepEqual(enriched.contentBlocks, [
    { type: "markdown", text: "查看：" },
    {
      type: "inline-visualization",
      file: "review.html",
      displayName: "review.html",
    },
  ]);
});
