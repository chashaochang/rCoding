import assert from "node:assert/strict";
import test from "node:test";
import { createConsoleConfirmDialogController } from "./console-assets/console-confirm-dialog.js";

class FakeClassList {
  private readonly values = new Set<string>();

  add(...values: string[]) {
    for (const value of values) this.values.add(value);
  }

  remove(...values: string[]) {
    for (const value of values) this.values.delete(value);
  }

  contains(value: string) {
    return this.values.has(value);
  }
}

class FakeElement extends EventTarget {
  classList = new FakeClassList();
  className = "";
  textContent = "";
  disabled = false;
  focusCount = 0;
  isConnected = true;

  private readonly attributes = new Map<string, string>();

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  focus() {
    this.focusCount += 1;
  }
}

class FakeDocument extends EventTarget {
  body = new FakeElement();
  activeElement: FakeElement | null = null;
}

function click(element: FakeElement) {
  element.dispatchEvent(new Event("click"));
}

function escapeEvent() {
  const event = new Event("keydown");
  Object.defineProperty(event, "key", { value: "Escape" });
  return event;
}

function createFixture(translate = (value: string) => value) {
  const documentRef = new FakeDocument();
  const dialog = new FakeElement();
  dialog.classList.add("hidden");
  const title = new FakeElement();
  const message = new FakeElement();
  const closeButton = new FakeElement();
  const cancelButton = new FakeElement();
  const confirmButton = new FakeElement();
  const controller = createConsoleConfirmDialogController({
    elements: {
      dialog,
      title,
      message,
      closeButton,
      cancelButton,
      confirmButton,
    },
    documentRef,
    requestFrame: (callback: () => void) => callback(),
    translate,
  });
  return {
    controller,
    documentRef,
    dialog,
    title,
    message,
    closeButton,
    cancelButton,
    confirmButton,
  };
}

test("Console 统一确认弹窗默认按钮跟随当前语言", async () => {
  const translations = new Map([
    ["确认操作", "Confirm action"],
    ["确认", "Confirm"],
    ["取消", "Cancel"],
  ]);
  const fixture = createFixture((value) => translations.get(value) ?? value);
  const result = fixture.controller.confirmAction({ message: "Original message" });

  assert.equal(fixture.title.textContent, "Confirm action");
  assert.equal(fixture.message.textContent, "Original message");
  assert.equal(fixture.confirmButton.textContent, "Confirm");
  assert.equal(fixture.cancelButton.textContent, "Cancel");

  click(fixture.cancelButton);
  assert.equal(await result, false);
});

test("Console 统一确认弹窗展示业务文案和危险操作样式", async () => {
  const fixture = createFixture();
  const returnFocus = new FakeElement();
  const result = fixture.controller.confirmAction({
    title: "删除通知渠道",
    message: "删除后将停止通过该渠道发送通知。",
    confirmLabel: "确认删除",
    cancelLabel: "取消",
    tone: "danger",
    returnFocus,
  });

  assert.equal(fixture.dialog.classList.contains("hidden"), false);
  assert.equal(fixture.dialog.getAttribute("aria-hidden"), "false");
  assert.equal(fixture.title.textContent, "删除通知渠道");
  assert.equal(fixture.message.textContent, "删除后将停止通过该渠道发送通知。");
  assert.equal(fixture.confirmButton.textContent, "确认删除");
  assert.equal(fixture.confirmButton.className, "danger-button");
  assert.equal(fixture.cancelButton.focusCount, 1);

  click(fixture.confirmButton);
  assert.equal(await result, true);
  assert.equal(fixture.dialog.classList.contains("hidden"), true);
  assert.equal(fixture.dialog.getAttribute("aria-hidden"), "true");
  assert.equal(returnFocus.focusCount, 1);
});

test("Console 统一确认弹窗的取消、关闭、遮罩和 Escape 均走安全分支", async () => {
  const fixture = createFixture();

  let result = fixture.controller.confirmAction({ title: "确认", message: "说明" });
  click(fixture.cancelButton);
  assert.equal(await result, false);

  result = fixture.controller.confirmAction({ title: "确认", message: "说明" });
  click(fixture.closeButton);
  assert.equal(await result, false);

  result = fixture.controller.confirmAction({ title: "确认", message: "说明" });
  click(fixture.dialog);
  assert.equal(await result, false);

  result = fixture.controller.confirmAction({ title: "确认", message: "说明" });
  const event = escapeEvent();
  let stopped = 0;
  Object.defineProperty(event, "stopImmediatePropagation", {
    value: () => { stopped += 1; },
  });
  fixture.documentRef.dispatchEvent(event);
  assert.equal(await result, false);
  assert.equal(stopped, 1);
});

test("Console 统一确认弹窗拒绝并发覆盖并在销毁时释放待处理请求", async () => {
  const fixture = createFixture();
  const first = fixture.controller.confirmAction({ title: "第一次", message: "说明" });
  const second = fixture.controller.confirmAction({ title: "第二次", message: "说明" });

  assert.equal(await second, false);
  assert.equal(fixture.title.textContent, "第一次");

  fixture.controller.dispose();
  assert.equal(await first, false);
  assert.equal(fixture.dialog.classList.contains("hidden"), true);
});

test("Console 统一确认弹窗缺少必要 DOM 时不会放行操作", async () => {
  const controller = createConsoleConfirmDialogController({
    elements: {},
    documentRef: new FakeDocument(),
    requestFrame: (callback: () => void) => callback(),
  });

  assert.equal(await controller.confirmAction({ title: "删除", message: "说明" }), false);
});

test("确认层只在打开时将正反向 Tab 留在可用按钮之间", async () => {
  const f = createFixture();
  function tab(from: FakeElement, backwards = false) {
    f.documentRef.activeElement = from;
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key: "Tab", shiftKey: backwards });
    f.documentRef.dispatchEvent(event);
    return event.defaultPrevented;
  }
  const result = f.controller.confirmAction();
  assert.equal(tab(f.confirmButton), true);
  assert.equal(f.closeButton.focusCount, 1);
  assert.equal(tab(f.closeButton, true), true);
  assert.equal(f.confirmButton.focusCount, 1);
  f.confirmButton.disabled = true;
  assert.equal(tab(f.cancelButton), true);
  assert.equal(tab(f.closeButton), false);
  click(f.cancelButton);
  assert.equal(await result, false);
  assert.equal(tab(f.cancelButton), false);
});
