import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SCROLLBAR_IDLE_MS,
  installAutoHideScrollbars,
} from "./console-assets/console-scrollbars.js";

test("Console 全站滚动条只在滚动期间显示", () => {
  let scrollListener: ((event: { target: unknown }) => void) | undefined;
  let timeoutCallback: (() => void) | undefined;
  const classes = new Set<string>();
  const target = {
    classList: {
      add: (value: string) => classes.add(value),
      remove: (value: string) => classes.delete(value),
    },
  };
  const document = {
    defaultView: {
      clearTimeout: () => {},
      setTimeout: (callback: () => void, delay: number) => {
        assert.equal(delay, DEFAULT_SCROLLBAR_IDLE_MS);
        timeoutCallback = callback;
        return 1;
      },
    },
    addEventListener: (
      type: string,
      listener: (event: { target: unknown }) => void,
      capture: boolean,
    ) => {
      assert.equal(type, "scroll");
      assert.equal(capture, true);
      scrollListener = listener;
    },
    removeEventListener: () => {},
  };

  installAutoHideScrollbars(document);
  scrollListener?.({ target });
  assert.equal(classes.has("console-scrollbar-active"), true);

  timeoutCallback?.();
  assert.equal(classes.has("console-scrollbar-active"), false);
});
