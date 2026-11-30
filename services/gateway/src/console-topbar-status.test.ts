import assert from "node:assert/strict";
import test from "node:test";
import { createTopbarStatusController } from "./console-assets/console-topbar-status.js";

class FakeClassList {
  private readonly values = new Set<string>();

  contains(value: string) {
    return this.values.has(value);
  }

  toggle(value: string, force?: boolean) {
    const enabled = force ?? !this.values.has(value);
    if (enabled) {
      this.values.add(value);
    } else {
      this.values.delete(value);
    }
    return enabled;
  }
}

class FakeElement extends EventTarget {
  readonly attributes = new Map<string, string>();

  readonly classList = new FakeClassList();

  focusCount = 0;

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(target: EventTarget | null) {
    return target === this;
  }

  focus() {
    this.focusCount += 1;
  }
}

class FakeMediaQuery extends EventTarget {
  constructor(public matches: boolean) {
    super();
  }

  setMatches(value: boolean) {
    this.matches = value;
    this.dispatchEvent(new Event("change"));
  }
}

test("Console 紧凑顶部状态浮窗支持完整关闭链路", () => {
  const documentTarget = new EventTarget();
  const mediaQuery = new FakeMediaQuery(true);
  const trigger = new FakeElement();
  const panel = new FakeElement();
  const controller = createTopbarStatusController({
    document: documentTarget,
    trigger,
    panel,
  });

  mediaQuery.setMatches(false);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(panel.getAttribute("aria-hidden"), "true");

  trigger.dispatchEvent(new Event("click"));
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(panel.getAttribute("aria-hidden"), "false");
  assert.equal(panel.classList.contains("is-open"), true);

  documentTarget.dispatchEvent(new Event("pointerdown"));
  assert.equal(panel.classList.contains("is-open"), false);

  trigger.dispatchEvent(new Event("click"));
  const escapeEvent = new Event("keydown");
  Object.defineProperty(escapeEvent, "key", { value: "Escape" });
  documentTarget.dispatchEvent(escapeEvent);
  assert.equal(panel.classList.contains("is-open"), false);
  assert.equal(trigger.focusCount, 1);

  mediaQuery.setMatches(true);
  mediaQuery.setMatches(false);
  assert.equal(panel.getAttribute("aria-hidden"), "true");
  trigger.dispatchEvent(new Event("click"));
  assert.equal(panel.classList.contains("is-open"), true);
  assert.equal(panel.getAttribute("aria-hidden"), "false");

  controller.destroy();
  trigger.dispatchEvent(new Event("click"));
  assert.equal(panel.getAttribute("aria-hidden"), "true");
});
