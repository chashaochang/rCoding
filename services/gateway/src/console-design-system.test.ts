import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  bindMenuPopover,
  bindNativeDialogBackdrop,
  registerEscapeLayer,
} from "./console-assets/console-overlay.js";
import { createTopbarStatusController } from "./console-assets/console-topbar-status.js";

type Listener = (event: FakeEvent) => void;

class FakeEvent {
  type: string;
  bubbles: boolean;
  defaultPrevented = false;
  propagationStopped = false;
  target: unknown = null;
  currentTarget: unknown = null;
  key = "";
  clientX = 0;
  clientY = 0;

  constructor(type: string, init: Partial<FakeEvent> = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    if (init.key !== undefined) this.key = init.key;
    if (init.clientX !== undefined) this.clientX = init.clientX;
    if (init.clientY !== undefined) this.clientY = init.clientY;
    if (init.target !== undefined) this.target = init.target;
  }

  preventDefault() {
    this.defaultPrevented = true;
  }

  stopPropagation() {
    this.propagationStopped = true;
  }
}

class FakeClassList {
  private set = new Set<string>();

  add(...names: string[]) {
    for (const name of names) if (name) this.set.add(name);
  }

  remove(...names: string[]) {
    for (const name of names) this.set.delete(name);
  }

  toggle(name: string, force?: boolean) {
    const next = force === undefined ? !this.set.has(name) : Boolean(force);
    if (next) this.set.add(name);
    else this.set.delete(name);
    return next;
  }

  contains(name: string) {
    return this.set.has(name);
  }
}

class FakeElement {
  tagName: string;
  hidden = false;
  disabled = false;
  isConnected = true;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  ownerDocument: FakeDocument;
  classList = new FakeClassList();
  private listeners = new Map<string, Listener[]>();

  constructor(tagName: string, ownerDocument: FakeDocument) {
    this.tagName = tagName.toUpperCase();
    this.ownerDocument = ownerDocument;
  }

  append(...nodes: FakeElement[]) {
    for (const node of nodes) {
      node.parent = this;
      this.children.push(node);
    }
  }

  setAttribute(name: string, value: string) {
    const normalized = String(value);
    this.attributes.set(name, normalized);
    if (name === "role" && normalized === "menuitem") {
      // 保留角色以便 querySelector 识别
    }
  }

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  contains(target: unknown): boolean {
    if (target === this) return true;
    for (const child of this.children) {
      if (child.contains(target)) return true;
    }
    return false;
  }

  closest(selector: string): FakeElement | null {
    let cursor: FakeElement | null = this;
    while (cursor) {
      if (cursor.matches(selector)) return cursor;
      cursor = cursor.parent;
    }
    return null;
  }

  matches(selector: string): boolean {
    return selector.split(",").map((s) => s.trim()).some((part) => {
      if (part === 'button:not([disabled])') {
        return this.tagName === "BUTTON" && !this.disabled;
      }
      if (part === '[role="menuitem"]:not([disabled])') {
        return this.getAttribute("role") === "menuitem" && !this.disabled;
      }
      return false;
    });
  }

  querySelectorAll(selector: string): FakeElement[] {
    const result: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) result.push(child);
        walk(child);
      }
    };
    walk(this);
    return result;
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }

  click() {
    this.dispatchEvent(new FakeEvent("click", { bubbles: true }));
  }

  getBoundingClientRect() {
    return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  }

  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event: FakeEvent) {
    if (!event.target) event.target = this;
    let cursor: FakeElement | null = this;
    while (cursor && !event.propagationStopped) {
      event.currentTarget = cursor;
      for (const listener of [...(cursor.listeners.get(event.type) ?? [])]) {
        listener(event);
      }
      cursor = event.bubbles ? cursor.parent : null;
    }
    if (event.bubbles && !event.propagationStopped) {
      this.ownerDocument.dispatchEvent(event);
    }
  }
}

class FakeDocument {
  activeElement: FakeElement | null = null;
  body: FakeElement;
  private listeners = new Map<string, Listener[]>();

  constructor() {
    this.body = new FakeElement("body", this);
  }

  createElement(tag: string) {
    return new FakeElement(tag, this);
  }

  addEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  removeEventListener(type: string, listener: Listener) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(listener);
    if (idx >= 0) list.splice(idx, 1);
  }

  dispatchEvent(event: FakeEvent) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) {
      listener(event);
    }
  }
}

test("console-overlay bindNativeDialogBackdrop 支持遮罩点击关闭且阻止从内部拖出误关", () => {
  const doc = new FakeDocument();
  const dialog = doc.createElement("dialog");
  dialog.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 400, width: 400, height: 300 });

  let dismissed = 0;
  let allow = true;
  const dispose = bindNativeDialogBackdrop(dialog, () => {
    dismissed += 1;
  }, { canDismiss: () => allow });

  // 从弹窗内部拖到遮罩松开，不应关闭弹窗
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 220, clientY: 220, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 0);

  // 点击对话框实体区域内，不应关闭
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 250, clientY: 250, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 250, clientY: 250, target: dialog }));
  assert.equal(dismissed, 0);

  // 遮罩内按下并松开，正常关闭
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 20, clientY: 20, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 1);

  // canDismiss 返回 false 时拒绝关闭
  allow = false;
  dialog.dispatchEvent(new FakeEvent("pointerdown", { clientX: 20, clientY: 20, target: dialog }));
  dialog.dispatchEvent(new FakeEvent("click", { clientX: 20, clientY: 20, target: dialog }));
  assert.equal(dismissed, 1);

  dispose();
});

test("console-overlay bindMenuPopover 统一管理开关、方向键导航、Escape 关闭与焦点归还", () => {
  const doc = new FakeDocument();
  const trigger = doc.createElement("button");
  const menu = doc.createElement("div");
  menu.hidden = true;
  const itemA = doc.createElement("button");
  const itemB = doc.createElement("button");
  menu.append(itemA, itemB);
  doc.body.append(trigger, menu);

  let opened = 0;
  let closed = 0;
  const popover = bindMenuPopover({
    trigger,
    menu,
    documentRef: doc,
    onOpen: () => { opened += 1; },
    onClose: () => { closed += 1; },
  });

  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  trigger.click();
  assert.equal(popover.isOpen(), true);
  assert.equal(menu.hidden, false);
  assert.equal(opened, 1);
  assert.equal(doc.activeElement, itemA);

  // ArrowDown 移动到下一菜单项
  doc.dispatchEvent(new FakeEvent("keydown", { key: "ArrowDown", bubbles: true }));
  assert.equal(doc.activeElement, itemB);

  // Escape 关闭并归还焦点给触发器
  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(popover.isOpen(), false);
  assert.equal(menu.hidden, true);
  assert.equal(closed, 1);
  assert.equal(doc.activeElement, trigger);

  // 点击菜单项自动收起
  trigger.click();
  assert.equal(popover.isOpen(), true);
  itemB.click();
  assert.equal(popover.isOpen(), false);

  popover.dispose();
});

test("console-overlay registerEscapeLayer 按优先级栈仅关闭最顶层激活浮层", () => {
  const doc = new FakeDocument();
  let lowerOpen = true;
  let upperOpen = true;
  const order: string[] = [];

  const offLower = registerEscapeLayer({
    isOpen: () => lowerOpen,
    close: () => { lowerOpen = false; order.push("lower"); },
    priority: 10,
    documentRef: doc,
  });
  const offUpper = registerEscapeLayer({
    isOpen: () => upperOpen,
    close: () => { upperOpen = false; order.push("upper"); },
    priority: 100,
    documentRef: doc,
  });

  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape" }));
  assert.deepEqual(order, ["upper"]);
  assert.equal(lowerOpen, true);

  doc.dispatchEvent(new FakeEvent("keydown", { key: "Escape" }));
  assert.deepEqual(order, ["upper", "lower"]);

  offLower();
  offUpper();
});

test("顶栏状态浮窗开启时触发互斥回调，并同步无障碍状态", () => {
  const doc = new FakeDocument();
  const trigger = doc.createElement("button");
  const panel = doc.createElement("div");
  doc.body.append(trigger, panel);

  let closedQuota = 0;
  const status = createTopbarStatusController({
    document: doc,
    trigger,
    panel,
    onOpen: () => { closedQuota += 1; },
  });

  trigger.click();
  assert.equal(closedQuota, 1);
  assert.equal(panel.classList.contains("is-open"), true);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");

  status.close();
  assert.equal(panel.classList.contains("is-open"), false);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  status.destroy();
});

test("Console 设计系统收敛左栏稳定性、顶栏浮层层级、右侧停靠分栏与管理页子 Tab 显隐规则", () => {
  const html = readFileSync(new URL("./console-assets/index.html", import.meta.url), "utf8");
  const css = readFileSync(new URL("./console-assets/console-design-system.css", import.meta.url), "utf8");
  const consoleJs = readFileSync(new URL("./console-assets/console.js", import.meta.url), "utf8");
  const memoryJs = readFileSync(new URL("./console-assets/console-memory.js", import.meta.url), "utf8");

  assert.match(html, /console-design-system\.css/);
  assert.match(html, /id="topbarLogoutButton"/);
  assert.match(html, /id="modelReasoningMoreButton"[^>]*aria-haspopup="menu"/);
  assert.doesNotMatch(html, /<p class="eyebrow">/);

  // 新建会话按钮不再被搬进左侧全局 Rail，避免切换页面造成导航图标垂直跳动
  assert.doesNotMatch(consoleJs, /getElementById\("sessionRailCreateSlot"\)/);
  assert.match(consoleJs, /setAttribute\("data-provider-tab",\s*name \|\| "config"\)/);
  assert.match(consoleJs, /setAttribute\("data-automation-tab",\s*name \|\| "tasks"\)/);

  // 顶栏弹层开启时通过 :has(...) 抬升外层 stacking context 层级
  assert.match(css, /\.app-shell > \.topbar:has\(\.topbar-runtime-strip\.is-open,\s*\.topbar-quota-strip\.is-open\)/);
  // 桌面端右侧停靠分栏直接锚定 .session-detail-pane > .session-tool-layer 且禁止在 :is() 内嵌套 :has()
  assert.match(css, /\.session-detail-pane:has\(> \.session-detail:not\(\.hidden\)\)\.has-inspector/);
  assert.doesNotMatch(css, /:is\([^)]*:has\(/);
  // Providers / Automation 切换子 Tab 时隐藏无关列表或按钮
  assert.match(css, /#view-providers\.console-workbench-page\[data-provider-tab\]:not\(\[data-provider-tab="config"\]\)\s*:is\(\.provider-list-panel,\s*#addProviderButton\)/);
  assert.match(css, /#view-automation\.console-workbench-page\[data-automation-tab="notifications"\]\s*#scheduleCreateButton/);

  // 记忆工作台顶部持久化切换头独立于星系画布，不再混入非 tab 动作按钮进 tablist
  assert.match(memoryJs, /memory-workbench-header/);
  assert.match(memoryJs, /memory-header-actions/);
  assert.match(memoryJs, /createMemoryGalaxy\(\{\s*parent:\s*main,\s*topActionsSlot:\s*null/);
  assert.doesNotMatch(memoryJs, /node\("details",\s*"memory-advanced"\)/);
});
