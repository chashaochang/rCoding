import assert from "node:assert/strict";
import test from "node:test";
import {
  PROVIDER_ADD_TYPES,
  createConsoleProviderAddDialogController,
} from "./console-assets/console-provider-add-dialog.js";

class FakeClassList {
  private readonly values = new Set<string>();

  add(value: string) {
    this.values.add(value);
  }

  remove(value: string) {
    this.values.delete(value);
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

  contains(value: string) {
    return this.values.has(value);
  }
}

class FakeElement extends EventTarget {
  classList = new FakeClassList();
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  textContent = "";
  disabled = false;
  focusCount = 0;

  private readonly attributes = new Map<string, string>();

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(target: EventTarget | null): boolean {
    return target === this || this.children.some((child) => child.contains(target));
  }

  append(...children: FakeElement[]) {
    this.children.push(...children);
  }

  querySelector(selector: string) {
    if (selector === "[data-provider-type]:not(:disabled)") {
      return this.children.find(
        (child) => Boolean(child.dataset.providerType) && !child.disabled,
      ) ?? null;
    }
    return null;
  }

  querySelectorAll(selector: string) {
    if (selector === "[data-provider-type]") {
      return this.children.filter((child) => Boolean(child.dataset.providerType));
    }
    return [];
  }

  closest(selector: string) {
    if (selector === "[data-provider-type]" && this.dataset.providerType) {
      return this;
    }
    return null;
  }

  focus() {
    this.focusCount += 1;
  }
}

function click(element: FakeElement) {
  element.dispatchEvent(new Event("click"));
}

function keyedEvent(key: string) {
  const event = new Event("keydown");
  Object.defineProperty(event, "key", { value: key });
  return event;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function createFixture(onSelect: (type: string) => Promise<unknown>) {
  const documentRef = new EventTarget();
  const trigger = new FakeElement();
  const dialog = new FakeElement();
  dialog.classList.add("hidden");
  const closeButton = new FakeElement();
  const cancelButton = new FakeElement();
  const options = new FakeElement();
  const status = new FakeElement();
  for (const type of PROVIDER_ADD_TYPES) {
    const option = new FakeElement();
    option.dataset.providerType = type;
    options.append(option);
  }
  dialog.append(closeButton, cancelButton, options, status);
  const controller = createConsoleProviderAddDialogController({
    elements: {
      trigger,
      dialog,
      closeButton,
      cancelButton,
      options,
      status,
    },
    onSelect,
    documentRef,
  });
  return {
    controller,
    documentRef,
    trigger,
    dialog,
    closeButton,
    cancelButton,
    options,
    status,
  };
}

test("Console 添加区包含 Antigravity、DevEco Code 和已有 Codex 配置入口", () => {
  assert.deepEqual(PROVIDER_ADD_TYPES, [
    "codex",
    "openai-compatible",
    "claude-code",
    "pi-agent",
    "deepseek-harness",
    "antigravity",
    "deveco-code",
    "codex-import",
  ]);
});

test("Console 添加 Provider 页内添加区支持打开、取消和局部 Escape，空白点击及全页 Escape 不关闭", () => {
  const fixture = createFixture(async () => ({}));

  click(fixture.trigger);
  assert.equal(fixture.dialog.classList.contains("hidden"), false);
  assert.equal(fixture.dialog.getAttribute("aria-hidden"), "false");
  assert.equal(fixture.options.children[0].focusCount, 1);

  click(fixture.cancelButton);
  assert.equal(fixture.dialog.classList.contains("hidden"), true);
  assert.equal(fixture.trigger.focusCount, 1);

  click(fixture.trigger);
  fixture.dialog.dispatchEvent(new Event("click"));
  assert.equal(fixture.dialog.classList.contains("hidden"), false);

  click(fixture.trigger);
  fixture.documentRef.dispatchEvent(keyedEvent("Escape"));
  assert.equal(fixture.dialog.classList.contains("hidden"), false);
  fixture.dialog.dispatchEvent(keyedEvent("Escape"));
  assert.equal(fixture.dialog.classList.contains("hidden"), true);
  assert.equal(fixture.trigger.focusCount, 2);

  fixture.controller.dispose();
});

test("Console 添加 Provider 创建期间阻止重复提交和关闭", async () => {
  const pending = deferred<Record<string, string>>();
  const selected: string[] = [];
  const fixture = createFixture(async (type) => {
    selected.push(type);
    return pending.promise;
  });

  click(fixture.trigger);
  click(fixture.options.children[1]);
  click(fixture.options.children[2]);
  click(fixture.closeButton);
  fixture.documentRef.dispatchEvent(keyedEvent("Escape"));

  assert.deepEqual(selected, ["openai-compatible"]);
  assert.equal(fixture.dialog.classList.contains("hidden"), false);
  assert.equal(fixture.dialog.getAttribute("aria-busy"), "true");
  assert.equal(fixture.options.children.every((item) => item.disabled), true);

  pending.resolve({ id: "provider-1" });
  await pending.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(fixture.dialog.classList.contains("hidden"), true);
  assert.equal(fixture.trigger.focusCount, 1);
});

test("Console 添加 Provider 失败后保留页内添加区并允许重试", async () => {
  let attempts = 0;
  const fixture = createFixture(async () => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error("Provider 创建失败");
    }
    return { id: "provider-2" };
  });

  click(fixture.trigger);
  click(fixture.options.children[0]);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(fixture.dialog.classList.contains("hidden"), false);
  assert.equal(fixture.status.textContent, "Provider 创建失败");
  assert.equal(fixture.status.getAttribute("data-tone"), "risk");
  assert.equal(fixture.options.children.every((item) => !item.disabled), true);

  click(fixture.options.children[0]);
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(attempts, 2);
  assert.equal(fixture.dialog.classList.contains("hidden"), true);
});
