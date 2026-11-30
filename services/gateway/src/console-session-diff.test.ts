import assert from "node:assert/strict";
import { test } from "node:test";
import {
  SESSION_DIFF_PAGE_SIZE,
  createSessionDiffState,
  resetSessionDiffState,
  sessionDiffUrl,
} from "./console-assets/console-session-diff.js";
import {
  splitUnifiedDiffContent,
  unifiedDiffChangeLines,
} from "./console-assets/console-diff-parser.js";

test("Console Diff 请求固定 300 行并支持服务端忽略空白", () => {
  assert.equal(SESSION_DIFF_PAGE_SIZE, 300);
  assert.equal(
    sessionDiffUrl("s/1", "src/a b.ts", { cursor: 300, ignoreWhitespace: true }),
    "/sessions/s%2F1/changes/diff?path=src%2Fa+b.ts&cursor=300&limit=300&ignoreWhitespace=true",
  );
});

test("Console split Diff 对齐替换、增删行和真实行号", () => {
  const parsed = splitUnifiedDiffContent(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -8,3 +8,4 @@
-const oldName = 1;
+const nextName = 1;
 keep();
+added();`);
  assert.deepEqual(parsed.changeLines, [5, 7]);
  assert.equal(parsed.leftLineNumbers[4], 8);
  assert.equal(parsed.rightLineNumbers[4], 8);
  assert.equal(parsed.leftLineClasses[6], "filler");
  assert.equal(parsed.rightLineClasses[6], "added");
  assert.match(parsed.leftText, /oldName/);
  assert.match(parsed.rightText, /nextName/);
});

test("Console split Diff 后续页使用服务端起始行号", () => {
  const parsed = splitUnifiedDiffContent("+next\n keep", { oldLine: 12, newLine: 21 });
  assert.equal(parsed.leftLineNumbers[0], null);
  assert.equal(parsed.rightLineNumbers[0], 21);
  assert.equal(parsed.leftLineNumbers[1], 12);
  assert.equal(parsed.rightLineNumbers[1], 22);
});

test("Console unified Diff 导航忽略文件头只定位真实增删行", () => {
  assert.deepEqual(unifiedDiffChangeLines(`--- a/a.ts
+++ b/a.ts
@@ -1 +1 @@
-old
+next`), [4, 5]);
});

test("Console Diff 切换文件时保留视图偏好但释放正文", () => {
  const state = createSessionDiffState();
  state.mode = "split";
  state.lineWrapping = true;
  state.path = "src/a.ts";
  state.chunk = { diff: "large" };
  resetSessionDiffState(state);
  assert.equal(state.mode, "split");
  assert.equal(state.lineWrapping, true);
  assert.equal(state.path, "");
  assert.equal(state.chunk, null);
});
