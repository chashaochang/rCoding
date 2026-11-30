import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { lexReplyMarkdown, withinReplyBudget } from "./console-assets/console-reply-markdown.js";
import { marked } from "./console-assets/vendor/marked-18.0.11.mjs";
import type { Token, Tokens } from "marked";
import { contrast, readableColor, replyColor, replyStyleTag } from "./console-assets/console-reply-style.js";
import { assistantAllowsHtml, closedHtmlFence, completeHtmlDocument, isHtmlFilePreview, withinHtmlBudget } from "./console-assets/console-reply-preview.js";
import { replyPreviewTemplate } from "./console-assets/console-reply-preview-shell.js";
import { agentTimelineItemView } from "./console-assets/console-agent-timeline.js";

const sample = JSON.parse(readFileSync(new URL("../../../tests/fixtures/rich-replies.json", import.meta.url), "utf8"));
function inlineText(tokens: Token[]): string {
  return tokens.map((t) => {
    if ("tokens" in t && t.tokens) return inlineText(t.tokens);
    return "text" in t ? t.text : "";
  }).join("");
}

test("中文断句双星号只加粗目标区间，保留流式、代码、转义和原文", () => {
  for (const [source, plain, expected] of sample.strongBoundaries) {
    const tokens = lexReplyMarkdown(source);
    const strong: string[] = [];
    marked.walkTokens(tokens, (t: Token) => {
      if (t.type === "strong" && t.tokens) strong.push(inlineText(t.tokens));
    });
    assert.deepEqual(strong, expected, source);
    assert.equal(inlineText((tokens[0] as Tokens.Paragraph).tokens), plain, source);
  }
});

test("列表、引用、表格内分别配对，不跨段或改写代码及链接目标", () => {
  const href = "https://example.invalid/。**x";
  const code = "**示例。**原样";
  const tokens = lexReplyMarkdown([
    "**未闭合。", "", "- **列表。**说明", "", "> **引用。**说明", "",
    "| 一 | 二 |", "| --- | --- |", "| **表格。**说明 | `**代码。**原样` |", "",
    `[链接](${href})`, "", "```text", code, "```",
  ].join("\n"));
  const strong: string[] = [], links: string[] = [], literals: string[] = [];
  marked.walkTokens(tokens, (t: Token) => {
    if (t.type === "strong") strong.push(t.raw);
    if (t.type === "link") links.push(t.href);
    if (t.type === "code" || t.type === "codespan") literals.push(t.text);
  });
  assert.deepEqual(strong, ["**列表。**", "**引用。**", "**表格。**"]);
  assert.deepEqual(links, [href]);
  assert.deepEqual(literals, ["**代码。**原样", code]);
});

test("共享色表和阈值：保留可读原色，明暗与同色底都可读", () => {
  for (const name of sample.colorCases) {
    const value = replyColor(name);
    assert.notEqual(value, null);
    for (const bg of [0xffffff, 0x111827, value]) {
      const actual = readableColor(value, bg);
      if (contrast(value, bg) >= 4.5) assert.equal(actual, value);
      assert.ok(contrast(actual, bg) >= 4.5);
    }
  }
  assert.equal(replyColor("rgb(4, 300, 5)"), null);
  assert.equal(replyStyleTag('<span onclick="noop">'), null);
  assert.equal(replyStyleTag('<span style="color:var(--panel)">')?.fg, null);
});

test("只为已完成的助手正文、完整围栏或鉴权获取的 HTML 文件提供预览", () => {
  assert.ok(completeHtmlDocument(sample.fullHtml));
  assert.ok(!completeHtmlDocument(sample.partialHtml));
  assert.ok(!completeHtmlDocument(sample.fragment));
  assert.ok(closedHtmlFence(`~~~~html\n${sample.fullHtml}\n~~~~~\n`));
  assert.ok(!closedHtmlFence(`~~~~html\n${sample.fullHtml}\n~~~`));
  assert.ok(isHtmlFilePreview("reports/REPORT.HTML", sample.fragment));
  assert.ok(!isHtmlFilePreview("reports/report.html.txt", sample.fullHtml));
  for (const status of ["streaming", "failed", "cancelled", "completed"]) {
    const item = agentTimelineItemView({itemId:"1", kind:"assistant-message", status, text:sample.fullHtml});
    assert.equal(assistantAllowsHtml(item), status === "completed");
  }
  assert.ok(!assistantAllowsHtml({kind:"user"}, true));
  assert.ok(!assistantAllowsHtml({kind:"assistant", textTruncated:true}));
  assert.ok(assistantAllowsHtml({kind:"assistant", textTruncated:true}, true));
});

test("按字节限制网页，预先限制行数/表格大小/引用深度，两端预览模板逐字一致", () => {
  assert.ok(withinHtmlBudget("a".repeat(262144)));
  assert.ok(!withinHtmlBudget("中".repeat(90000)));
  assert.ok(withinReplyBudget(sample.mixed));
  for (const source of ["|".repeat(66), ("|".repeat(50)+"\n").repeat(130), "\n".repeat(4096), "> ".repeat(50)+"x"]) {
    assert.ok(!withinReplyBudget(source));
  }
  const flutter = readFileSync(new URL("../../../apps/mobile/lib/models/reply_preview_shell.dart",import.meta.url),"utf8");
  assert.ok(flutter.includes(`r'''${replyPreviewTemplate}'''`));
});
