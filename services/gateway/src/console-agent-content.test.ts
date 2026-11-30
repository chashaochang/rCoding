import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  agentContentCanLoadMore,
  agentContentDisplayText,
  agentContentLoadedBytes,
  beginAgentContentPageRequest,
  completeAgentContentPageRequest,
  ensureAgentContentDisplay,
} from "./console-assets/console-agent-content.js";

function reference(overrides = {}) {
  return {
    contentRef: "agent-content:v1:session:item",
    totalBytes: 1_000_000,
    retainedBytes: 1_000_000,
    omittedBytes: 0,
    ...overrides,
  };
}

test("Console 大内容按 256 KiB 分页并限制单视图为 2 MiB", () => {
  const displays = new Map();
  const display = ensureAgentContentDisplay(displays, reference({
    totalBytes: 4 * 1024 * 1024,
    retainedBytes: 4 * 1024 * 1024,
  }));
  assert.ok(display);

  for (let index = 0; index < 8; index += 1) {
    const request = beginAgentContentPageRequest(display, {
      pageBytes: 256 * 1024,
      maxViewBytes: 2 * 1024 * 1024,
    });
    assert.ok(request);
    assert.equal(request.offset, index * 256 * 1024);
    assert.equal(completeAgentContentPageRequest(display, request, {
      contentRef: display.contentRef,
      text: "x".repeat(request.limit),
      startByte: request.offset,
      endByte: request.offset + request.limit,
      totalBytes: display.totalBytes,
      retainedBytes: display.retainedBytes,
      omittedBytes: 0,
    }), true);
  }

  assert.equal(agentContentLoadedBytes(display), 2 * 1024 * 1024);
  assert.equal(agentContentCanLoadMore(display, 2 * 1024 * 1024), false);
  assert.equal(beginAgentContentPageRequest(display), null);
});

test("Console 大内容可切换到已保留内容末尾", () => {
  const display = ensureAgentContentDisplay(new Map(), reference());
  assert.ok(display);
  const request = beginAgentContentPageRequest(display, {
    mode: "tail",
    pageBytes: 256 * 1024,
  });

  assert.ok(request);
  assert.equal(request.offset, 1_000_000 - 256 * 1024);
  assert.equal(request.replace, true);
  assert.equal(request.mode, "tail");
});

test("Console 大内容在压缩边界明确标出未保留区间", () => {
  const display = ensureAgentContentDisplay(new Map(), reference({
    totalBytes: 96,
    retainedBytes: 64,
    omittedBytes: 32,
  }));
  assert.ok(display);
  const request = beginAgentContentPageRequest(display, { pageBytes: 64 });
  assert.ok(request);
  completeAgentContentPageRequest(display, request, {
    contentRef: display.contentRef,
    text: `${"头".repeat(8)}${"尾".repeat(8)}`,
    startByte: 0,
    endByte: 48,
    totalBytes: 80,
    retainedBytes: 48,
    omittedBytes: 32,
    omittedRange: { startByte: 24, endByte: 56 },
  });

  assert.equal(
    agentContentDisplayText(display, { omitted: "<省略>", unloaded: "<未加载>" }),
    `${"头".repeat(8)}<省略>${"尾".repeat(8)}`,
  );
});

test("Console 完整内容控件覆盖分页、末尾和保留内容下载", () => {
  const source = readFileSync(
    new URL("./console-assets/console-agent-content-view.js", import.meta.url),
    "utf8",
  );

  assert.match(source, /offset: String\(request\.offset\)/);
  assert.match(source, /limit: String\(request\.limit\)/);
  assert.match(source, /current\.mode === "tail" \? t\("从头查看"\) : t\("查看末尾"\)/);
  assert.match(source, /current\.omittedBytes > 0[\s\S]*t\("下载已保留内容"\)/);
  assert.match(source, /loadedBytes >= maxViewBytes/);
});
