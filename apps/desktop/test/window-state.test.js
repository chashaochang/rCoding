import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_WINDOW_HEIGHT,
  DEFAULT_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  normalizeWindowState,
} from "../src/window-state.js";

const displays = [
  {
    id: 1,
    primary: true,
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
  },
  {
    id: 2,
    primary: false,
    workArea: { x: 1920, y: 0, width: 1280, height: 1024 },
  },
];

test("有效窗口状态保持不变", () => {
  assert.deepEqual(
    normalizeWindowState({
      bounds: { x: 2000, y: 40, width: 1100, height: 800 },
      maximized: true,
    }, displays),
    {
      bounds: { x: 2000, y: 40, width: 1100, height: 800 },
      maximized: true,
    },
  );
});

test("无效尺寸和离屏窗口回到主屏默认位置", () => {
  const result = normalizeWindowState({
    bounds: { x: 9000, y: -5000, width: -1, height: Number.NaN },
    maximized: "yes",
  }, displays);

  assert.equal(result.bounds.width, DEFAULT_WINDOW_WIDTH);
  assert.equal(result.bounds.height, DEFAULT_WINDOW_HEIGHT);
  assert.equal(result.bounds.x, 240);
  assert.equal(result.bounds.y, 70);
  assert.equal(result.maximized, false);
});

test("尺寸不会小于桌面工作台最小值", () => {
  const result = normalizeWindowState({
    bounds: { x: 100, y: 100, width: 320, height: 240 },
    maximized: false,
  }, displays);

  assert.equal(MIN_WINDOW_WIDTH, 720);
  assert.equal(result.bounds.width, 720);
  assert.equal(result.bounds.height, MIN_WINDOW_HEIGHT);
});

test("窗口至少保留 80 x 80 的可见区域", () => {
  const visible = normalizeWindowState({
    bounds: { x: 1840, y: 960, width: 1024, height: 680 },
    maximized: false,
  }, displays);
  assert.equal(visible.bounds.x, 1840);

  const hidden = normalizeWindowState({
    bounds: { x: 1850, y: 970, width: 1024, height: 680 },
    maximized: false,
  }, [displays[0]]);
  assert.equal(hidden.bounds.x, 448);
  assert.equal(hidden.bounds.y, 180);
});
