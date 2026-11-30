import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TURN_FILE_VISIBLE_LIMIT,
  splitTurnFilePath,
  turnFileListRenderSignature,
  turnFileListView,
} from "./console-assets/console-session-turn-files.js";

function summary(count: number, totalCount = count) {
  return {
    totalCount,
    truncated: totalCount > count,
    files: Array.from({ length: count }, (_, index) => ({
      path: `src/features/feature-${index}.ts`,
      status: index === 0 ? "unknown" : "modified",
      insertions: index + 1,
      deletions: index,
      updatedAt: "2026-09-28T00:00:00.000Z",
    })),
  };
}

test("11 个逐轮文件默认完整显示", () => {
  const view = turnFileListView(summary(11));
  assert.equal(DEFAULT_TURN_FILE_VISIBLE_LIMIT, 12);
  assert.equal(view.visibleFiles.length, 11);
  assert.equal(view.hiddenCount, 0);
  assert.equal(view.unavailableCount, 0);
});

test("超过 12 个文件默认折叠并可在原位展开", () => {
  const collapsed = turnFileListView(summary(20));
  const expanded = turnFileListView(summary(20), true);
  assert.equal(collapsed.visibleFiles.length, 12);
  assert.equal(collapsed.hiddenCount, 8);
  assert.equal(expanded.visibleFiles.length, 20);
  assert.equal(expanded.hiddenCount, 0);
});

test("超过协议预览上限时保留未下发数量", () => {
  const view = turnFileListView(summary(32, 33), true);
  assert.equal(view.visibleFiles.length, 32);
  assert.equal(view.unavailableCount, 1);
});

test("文件路径拆分为突出文件名和弱化目录", () => {
  assert.deepEqual(splitTurnFilePath("src/features/panel.ts"), {
    name: "panel.ts",
    directory: "src/features",
  });
  assert.deepEqual(splitTurnFilePath("README.md"), {
    name: "README.md",
    directory: "",
  });
});

test("未知状态不展示伪造的增删行数", () => {
  const view = turnFileListView(summary(2));
  assert.equal(view.visibleFiles[0]?.showCounts, false);
  assert.equal(view.visibleFiles[1]?.showCounts, true);
});

test("文件清单签名只跟随当前可见内容和展开状态", () => {
  const initial = summary(20);
  const timestampOnly = {
    ...initial,
    files: initial.files.map((file) => ({
      ...file,
      updatedAt: "2026-09-29T00:00:00.000Z",
    })),
  };
  const hiddenFileChanged = {
    ...initial,
    files: initial.files.map((file, index) => index === 15
      ? { ...file, path: "src/features/renamed-hidden.ts", insertions: 99 }
      : file),
  };

  assert.equal(
    turnFileListRenderSignature(initial, false),
    turnFileListRenderSignature(timestampOnly, false),
  );
  assert.equal(
    turnFileListRenderSignature(initial, false),
    turnFileListRenderSignature(hiddenFileChanged, false),
  );
  assert.notEqual(
    turnFileListRenderSignature(initial, true),
    turnFileListRenderSignature(hiddenFileChanged, true),
  );
  assert.notEqual(
    turnFileListRenderSignature(initial, false),
    turnFileListRenderSignature(initial, true),
  );
});
