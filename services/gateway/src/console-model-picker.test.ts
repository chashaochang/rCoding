import assert from "node:assert/strict";
import test from "node:test";
import { createConsoleSessionRuntimeConfigController } from "./console-assets/console-session-runtime-config.js";
import {
  buildModelPickerGroups,
  createModelPicker,
  filterModelPickerGroups,
  modelPickerValueKey,
  MODEL_PICKER_PAGE_SIZE,
  MODEL_PICKER_SEARCH_THRESHOLD,
} from "./console-assets/console-model-picker.js";

const provider = (providerConfigId: string, count = 1, label = providerConfigId) => ({
  providerConfigId, label,
  models: Array.from({ length: count }, (_, i) => ({ id: `model-${i}`, label: `型号 ${i}` })),
});

test("相同型号按配置实体隔离，不按 provider 类型或显示名合并", () => {
  const catalog = [provider("config-a", 1, "同名配置"), provider("config-b", 1, "同名配置")];
  const groups = buildModelPickerGroups(catalog, { providerConfigId: "config-b", modelId: "model-0" });
  assert.equal(groups.length, 2);
  assert.notEqual(groups[0].options[0].key, groups[1].options[0].key);
  assert.equal(groups[0].options[0].selected, false);
  assert.equal(groups[1].options[0].selected, true);
  assert.notEqual(modelPickerValueKey({ providerConfigId: "a/b", modelId: "c" }),
    modelPickerValueKey({ providerConfigId: "a", modelId: "b/c" }));
});

test("只显示具体模型；零模型配置不伪造默认项", () => {
  const groups = buildModelPickerGroups({ providers: [provider("empty", 0), provider("full", 2)] },
    { providerConfigId: "empty", modelId: "" });
  assert.equal(groups[0].options.length, 0);
  assert.deepEqual(groups[1].options.map((item) => item.modelId), ["model-0", "model-1"]);
});

test("CLI 默认模型以空型号选择准确的 Provider 配置", () => {
  const [group] = buildModelPickerGroups([{
    providerConfigId: "agy-id", label: "Antigravity CLI", models: [],
    defaultModelSource: "runtime-default", capabilities: { runtimeConfig: { model: false } },
  }], { providerConfigId: "agy-id", modelId: "" });
  assert.deepEqual(group.options.map(({ providerConfigId, modelId, label, selected }) =>
    ({ providerConfigId, modelId, label, selected })), [{
    providerConfigId: "agy-id", modelId: "", label: "由 Provider 决定", selected: true,
  }]);
});

test("组内自然排序、去重，保持配置顺序且不修改输入", () => {
  const catalog = [{ providerConfigId: "z", label: "配置 Z", models: [
    { id: "m10", label: "Model 10" }, { id: "m2", label: "Model 2" },
    { id: "m2", label: "重复" }, { id: "", label: "伪默认" },
  ] }, provider("a", 0)];
  const snapshot = structuredClone(catalog);
  const groups = buildModelPickerGroups(catalog);
  assert.deepEqual(groups.map((group) => group.providerConfigId), ["z", "a"]);
  assert.deepEqual(groups[0].options.map((item) => item.modelId), ["m2", "m10"]);
  assert.deepEqual(catalog, snapshot);
});

test("保留目录外当前型号且选中，不污染其他配置", () => {
  const groups = buildModelPickerGroups([provider("a", 0), provider("b", 1)],
    { providerConfigId: "a", modelId: "private/model", modelLabel: "私有型号" });
  assert.equal(groups[0].options[0].modelId, "private/model");
  assert.equal(groups[0].options[0].label, "私有型号");
  assert.equal(groups[0].options[0].outsideCatalog, true);
  assert.equal(groups[0].options[0].selected, true);
  assert.equal(groups[1].options.some((item) => item.modelId === "private/model"), false);
  assert.equal(filterModelPickerGroups(groups, "private/model").total, 1);
});

test("当前配置已不在目录时仅保留具体当前型号", () => {
  const groups = buildModelPickerGroups([], { providerConfigId: "archived", providerLabel: "归档配置", modelId: "manual" });
  assert.equal(groups[0].label, "归档配置");
  assert.deepEqual(groups[0].options.map((item) => item.modelId), ["manual"]);
  assert.equal(groups[0].options[0].selected, true);
  assert.equal(buildModelPickerGroups([], { providerConfigId: "archived", modelId: "" })[0].options.length, 0);
});

test("跨全部配置搜索 label/ID、大小写与多词，再应用分页", () => {
  const groups = buildModelPickerGroups([provider("first", 70), provider("second", 70, "备用配置")]);
  const firstPage = filterModelPickerGroups(groups);
  assert.equal(firstPage.total, 140);
  assert.equal(firstPage.visibleCount, MODEL_PICKER_PAGE_SIZE);
  assert.equal(firstPage.hasMore, true);
  const nextPage = filterModelPickerGroups(groups, "", 120);
  assert.equal(nextPage.visibleCount, 120);
  assert.equal(nextPage.groups.length, 2);
  assert.equal(filterModelPickerGroups(groups, "  SECOND   MODEL-69  ").total, 1);
  assert.equal(filterModelPickerGroups(groups, "备用配置 型号 69").total, 1);
  assert.equal(filterModelPickerGroups(groups, "不存在").total, 0);
  assert.equal(filterModelPickerGroups(groups, "second", 1).visibleCount, 1);
  assert.equal(filterModelPickerGroups(groups, "", -1).visibleCount, 0);
  assert.equal(filterModelPickerGroups(groups, "", Infinity).visibleCount, 60);
});

test("折叠组只保留标题与匹配数，不占分页预算；搜索时忽略折叠", () => {
  const groups = buildModelPickerGroups([provider("first", 70), provider("second", 3)]);
  const collapsed = filterModelPickerGroups(groups, "", MODEL_PICKER_PAGE_SIZE, new Set(["second"]));
  assert.deepEqual(collapsed.groups.map((group) => [group.providerConfigId, group.collapsed, group.options.length, group.optionCount]),
    [["first", true, 0, 70], ["second", false, 3, 3]]);
  assert.equal(collapsed.total, 3);
  assert.equal(collapsed.hasMore, false);
  const allCollapsed = filterModelPickerGroups(groups, "", MODEL_PICKER_PAGE_SIZE, new Set());
  assert.equal(allCollapsed.groups.length, 2);
  assert.equal(allCollapsed.total, 0);
  const searching = filterModelPickerGroups(groups, "model-2", MODEL_PICKER_PAGE_SIZE, new Set());
  assert.deepEqual(searching.groups.map((group) => [group.providerConfigId, group.collapsed, group.options.length]),
    [["first", false, 11], ["second", false, 1]]);
  // 未传展开集合时保持旧行为：全部展开。
  assert.equal(filterModelPickerGroups(groups).groups.every((group) => !group.collapsed), true);
});

test("原始配置与型号 label 不翻译，不插入默认模型", () => {
  const groups = buildModelPickerGroups([provider("a", 1, "配置")], null, { t: (text: string) => `译:${text}` });
  assert.equal(groups[0].label, "配置");
  assert.equal(groups[0].options[0].label, "型号 0");
  assert.equal(groups[0].options.length, 1);
});

// 无浏览器依赖的小型 DOM 替身：覆盖事件生命周期、焦点与分页，不模拟浏览器布局。
class FakeNode {
  nodeType = 1;
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  attributes = new Map<string, string>();
  listeners = new Map<string, Set<(event: any) => void>>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  classes = new Set<string>();
  classList = {
    contains: (name: string) => this.classes.has(name),
    add: (name: string) => { this.classes.add(name); },
    remove: (name: string) => { this.classes.delete(name); },
    toggle: (name: string, force = !this.classes.has(name)) => {
      if (force) this.classes.add(name); else this.classes.delete(name);
      return force;
    },
  };
  hidden = false;
  disabled = false;
  textContent = "";
  className = "";
  value = "";
  tabIndex = 0;
  scrollTop = 0;
  clientHeight = 160;
  offsetTop = 0;
  offsetHeight = 44;
  rect = { left: 50, top: 100, bottom: 144, width: 120 };
  measurements = 0;
  constructor(public ownerDocument: FakeDocument, public tagName = "div") {}
  get id() { return this.getAttribute("id") || ""; }
  set id(value: string) { this.setAttribute("id", value); }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string) { this.attributes.delete(name); }
  append(...nodes: FakeNode[]) {
    for (const node of nodes) {
      if (node.tagName === "fragment") { this.append(...node.children); continue; }
      node.parentNode = this;
      this.children.push(node);
    }
  }
  replaceChildren(...nodes: FakeNode[]) {
    for (const node of this.children) node.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  contains(node: FakeNode | null): boolean {
    return node === this || this.children.some((child) => child.contains(node));
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    this.parentNode = null;
  }
  focus() { this.ownerDocument.activeElement = this; this.fire("focus"); }
  click() { this.fire("click"); }
  getBoundingClientRect() { this.measurements += 1; return this.rect; }
  addEventListener(type: string, listener: (event: any) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: any) => void) { this.listeners.get(type)?.delete(listener); }
  fire(type: string, extra: Record<string, unknown> = {}) {
    const event = { type, target: this, defaultPrevented: false, propagationStopped: false,
      preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.propagationStopped = true; }, ...extra };
    for (const listener of this.listeners.get(type) || []) listener(event);
    return event;
  }
  find(className: string): FakeNode[] {
    const own = this.className.split(/\s+/u).includes(className);
    return [...(own ? [this] : []), ...this.children.flatMap((child) => child.find(className))];
  }
}
class FakeDocument extends FakeNode {
  activeElement: FakeNode | null = null;
  body = new FakeNode(this, "body");
  defaultView: FakeNode & { innerWidth: number; innerHeight: number };
  constructor() {
    super(null as unknown as FakeDocument, "document");
    this.ownerDocument = this;
    this.defaultView = Object.assign(new FakeNode(this, "window"), { innerWidth: 800, innerHeight: 600 });
  }
  createElement(tagName: string) { return new FakeNode(this, tagName); }
  createDocumentFragment() { return new FakeNode(this, "fragment"); }
}
function setup(count = 1) {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  const popover = document.createElement("div");
  let catalog = [provider("a", count, "测试配置")];
  const selected: { providerConfigId: string; modelId: string }[] = [];
  const picker = createModelPicker({ anchor, popover, getCatalog: () => catalog,
    getSelection: () => ({ providerConfigId: "a", modelId: "" }),
    onSelect: (value: { providerConfigId: string; modelId: string }) => selected.push(value) });
  return { document, anchor, popover, picker, selected, setCatalog: (next: typeof catalog) => { catalog = next; } };
}

test("DOM 搜索阈值 12，首次最多 60 条；加载更多后输入重置预算", () => {
  assert.equal(MODEL_PICKER_SEARCH_THRESHOLD, 12);
  for (const [count, hidden] of [[11, true], [12, false]] as const) {
    const env = setup(count);
    env.picker.open();
    assert.equal(env.popover.find("console-model-picker-search")[0].hidden, hidden);
    env.picker.destroy();
  }
  const env = setup(130);
  env.picker.open();
  assert.equal(env.popover.find("console-model-picker-option").length, 60);
  env.popover.find("console-model-picker-more")[0].click();
  assert.equal(env.popover.find("console-model-picker-option").length, 120);
  const search = env.popover.find("console-model-picker-search")[0];
  search.value = "model-129";
  search.fire("input");
  assert.equal(env.popover.find("console-model-picker-option").length, 1);
  search.value = "";
  search.fire("input");
  assert.equal(env.popover.find("console-model-picker-option").length, 60);
  assert.equal(env.anchor.measurements, 1);
  env.picker.destroy();
});

test("DOM 上下/Home/End、加载更多与 Enter 选择保留二元组", () => {
  const env = setup(70);
  env.anchor.fire("keydown", { key: "ArrowDown" });
  const options = () => env.popover.find("console-model-picker-option");
  assert.equal(env.document.activeElement, options()[0]);
  env.popover.fire("keydown", { key: "End", target: env.document.activeElement });
  assert.equal(env.document.activeElement, options()[59]);
  env.popover.fire("keydown", { key: "ArrowDown", target: env.document.activeElement });
  assert.equal(env.document.activeElement, env.popover.find("console-model-picker-more")[0]);
  env.document.activeElement!.click();
  assert.equal(options().length, 70);
  assert.equal(env.document.activeElement, options()[60]);
  env.popover.fire("keydown", { key: "Home", target: env.document.activeElement });
  assert.equal(env.document.activeElement, options()[0]);
  env.popover.fire("keydown", { key: "ArrowUp", target: env.document.activeElement });
  assert.equal(env.document.activeElement, options()[69]);
  const search = env.popover.find("console-model-picker-search")[0];
  search.focus(); search.value = "model-69"; search.fire("input");
  env.popover.fire("keydown", { key: "Enter", target: search });
  assert.deepEqual(env.selected, [{ providerConfigId: "a", modelId: "model-69" }]);
  assert.equal(env.popover.hidden, true);
  assert.equal(env.document.activeElement, env.anchor);
  env.picker.destroy();
});

test("DOM Escape 不冒泡，Tab 回锚点后保留默认跳转，外部点击不抢焦点", () => {
  const env = setup();
  env.picker.open();
  const escape = env.popover.fire("keydown", { key: "Escape" });
  assert.equal(escape.defaultPrevented, true);
  assert.equal(escape.propagationStopped, true);
  assert.equal(env.document.activeElement, env.anchor);
  env.picker.open();
  const tab = env.popover.fire("keydown", { key: "Tab" });
  assert.equal(tab.defaultPrevented, false);
  assert.equal(env.popover.hidden, true);
  assert.equal(env.document.activeElement, env.anchor);
  env.picker.open();
  const outside = env.document.createElement("button"); outside.focus();
  env.document.fire("pointerdown", { target: outside });
  assert.equal(env.popover.hidden, true);
  assert.equal(env.document.activeElement, outside);
  env.picker.destroy();
});

test("DOM 打开时定位限高，内部滚动不关闭，外部滚动及 resize 关闭并卸载监听", () => {
  const env = setup(70);
  env.anchor.rect = { left: 750, top: 520, bottom: 564, width: 120 };
  env.picker.open();
  assert.equal(env.popover.dataset.placement, "top");
  assert.equal(env.popover.style.maxHeight, "480px");
  assert.equal(env.popover.style.left, "492px");
  env.document.fire("scroll", { target: env.popover.find("console-model-picker-list")[0] });
  assert.equal(env.popover.hidden, false);
  env.picker.render();
  assert.equal(env.anchor.measurements, 1);
  env.document.fire("scroll");
  assert.equal(env.popover.hidden, true);
  assert.equal(env.document.listeners.get("scroll")!.size, 0);
  env.picker.open();
  env.document.defaultView.fire("resize");
  assert.equal(env.popover.hidden, true);
  assert.equal(env.document.defaultView.listeners.get("resize")!.size, 0);
  env.picker.destroy();
});

test("DOM 使用 textContent，重开读新内存，destroy 清理且不可再次打开", () => {
  const env = setup();
  env.setCatalog([provider("a", 1, '<img src=x onerror="alert(1)">')]);
  env.picker.open();
  assert.equal(env.popover.find("console-model-picker-heading")[0].textContent, '<img src=x onerror="alert(1)">');
  env.popover.find("console-model-picker-option")[0].click();
  assert.deepEqual(env.selected, [{ providerConfigId: "a", modelId: "model-0" }]);
  env.setCatalog([provider("b", 0)]);
  env.picker.open();
  // 当前配置 a 已不在目录中，会作为第二组保留；多组时标题是折叠按钮，文字在 label 里。
  assert.deepEqual(env.popover.find("console-model-picker-group-label").map((node) => node.textContent), ["b", "a"]);
  env.picker.destroy(); env.picker.destroy(); env.picker.open();
  assert.equal(env.popover.hidden, true);
  assert.equal(env.popover.children.length, 0);
  assert.equal(env.anchor.getAttribute("aria-controls"), null);
  assert.equal(env.anchor.listeners.get("click")!.size, 0);
  assert.equal(env.popover.listeners.get("keydown")!.size, 0);
});

function setupGroups(selection: { providerConfigId: string; modelId: string } | null) {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  const popover = document.createElement("div");
  const selected: { providerConfigId: string; modelId: string }[] = [];
  const catalog = [provider("team", 3, "Team"), provider("personal", 2, "Personal"), provider("empty", 0, "Empty")];
  const picker = createModelPicker({ anchor, popover, getCatalog: () => catalog, getSelection: () => selection,
    onSelect: (value: { providerConfigId: string; modelId: string }) => selected.push(value) });
  const toggles = () => popover.find("console-model-picker-group-toggle");
  const options = () => popover.find("console-model-picker-option");
  return { document, anchor, popover, picker, selected, toggles, options };
}

test("DOM 多配置默认全部折叠，选中配置也不展开；点击标题切换且计数可见", () => {
  const env = setupGroups({ providerConfigId: "personal", modelId: "model-1" });
  env.picker.open();
  assert.deepEqual(env.toggles().map((node) => node.getAttribute("aria-expanded")), ["false", "false", "false"]);
  assert.deepEqual(env.popover.find("console-model-picker-group-count").map((node) => node.textContent), ["3", "2", "0"]);
  assert.equal(env.options().length, 0);
  assert.equal(env.document.activeElement, env.toggles()[0]);
  env.toggles()[1].click();
  assert.equal(env.options()[1].getAttribute("aria-selected"), "true");
  env.toggles()[0].click();
  assert.equal(env.toggles()[0].getAttribute("aria-expanded"), "true");
  assert.equal(env.options().length, 5);
  assert.equal(env.document.activeElement, env.toggles()[0]);
  env.options()[1].click();
  assert.deepEqual(env.selected, [{ providerConfigId: "team", modelId: "model-1" }]);
  // 重新打开时全部折叠，方便直接定位其他 Provider。
  env.picker.open();
  assert.deepEqual(env.toggles().map((node) => node.getAttribute("aria-expanded")), ["false", "false", "false"]);
  env.picker.destroy();
});

test("DOM 无当前选择时全部折叠；左右方向键展开收起，上下键在标题与型号间移动", () => {
  const env = setupGroups(null);
  env.anchor.fire("keydown", { key: "ArrowDown" });
  assert.equal(env.options().length, 0);
  assert.equal(env.document.activeElement, env.toggles()[0]);
  env.popover.fire("keydown", { key: "ArrowDown", target: env.document.activeElement });
  assert.equal(env.document.activeElement, env.toggles()[1]);
  env.popover.fire("keydown", { key: "ArrowRight", target: env.document.activeElement });
  assert.equal(env.toggles()[1].getAttribute("aria-expanded"), "true");
  assert.equal(env.document.activeElement, env.toggles()[1]);
  env.popover.fire("keydown", { key: "ArrowDown", target: env.document.activeElement });
  assert.equal(env.document.activeElement, env.options()[0]);
  // 在型号上按左键收起所属配置，焦点回到该配置标题。
  env.popover.fire("keydown", { key: "ArrowLeft", target: env.document.activeElement });
  assert.equal(env.toggles()[1].getAttribute("aria-expanded"), "false");
  assert.equal(env.document.activeElement, env.toggles()[1]);
  assert.equal(env.options().length, 0);
  env.popover.fire("keydown", { key: "Enter", target: env.document.activeElement });
  assert.deepEqual(env.selected, []);
  env.picker.destroy();
});

test("DOM 单一配置不显示折叠按钮，标题仅作说明", () => {
  const env = setup(3);
  env.picker.open();
  assert.equal(env.popover.find("console-model-picker-group-toggle").length, 0);
  assert.equal(env.popover.find("console-model-picker-heading")[0].textContent, "测试配置");
  assert.equal(env.popover.find("console-model-picker-option").length, 3);
  env.picker.destroy();
});

test("外部控制器可手动打开，并通过关闭原因同步状态", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  const popover = document.createElement("div");
  const reasons: string[] = [];
  const picker = createModelPicker({ anchor, popover, bindAnchor: false,
    getCatalog: () => [provider("a")], getSelection: () => null, onSelect: () => {},
    onClose: ({ reason }: { reason: string }) => reasons.push(reason) });
  anchor.click();
  assert.equal(popover.hidden, true);
  picker.open(); popover.fire("keydown", { key: "Escape" });
  picker.open(); popover.find("console-model-picker-option")[0].click();
  picker.open(); picker.close(false);
  assert.deepEqual(reasons, ["escape", "select", "programmatic"]);
  picker.destroy();
});

function setupRuntime(serviceTier = "") {
  const document = new FakeDocument();
  const elements = Object.fromEntries(["button", "summary", "popover", "rootPanel", "modelPanel",
    "modelButton", "modelValue", "modelBack", "reasoningValue"].map((name) => [name, document.createElement("div")]));
  let session = { id: "session-a", provider: "codex", providerConfigId: "config-a", modelOverride: "manual", reasoningEffort: "", serviceTier };
  const state: any = { selectedSessionId: session.id, sessions: [session] };
  const saved: any[] = [];
  const controller = createConsoleSessionRuntimeConfigController({ state, elements,
    getSelectedSession: () => session,
    getSessionModels: () => provider("unused", 1).models,
    getProviderCatalog: () => ({ providerConfigId: session.providerConfigId, label: "当前配置", models: [] }),
    getProviderCapabilities: () => ({ provider: "codex" }),
    saveDraft: (draft: any) => { saved.push(draft); session = { ...session, modelOverride: draft.model }; },
    requestJson: async () => { throw new Error("不应发网络请求"); },
    upsertSession: () => {}, notify: () => {}, renderShell: () => {}, documentRef: document,
    requestFrame: (callback: () => void) => callback(),
  });
  return { document, elements, state, saved, controller,
    setConfig: (providerConfigId: string) => { session = { ...session, providerConfigId }; } };
}

test("运行配置 modelOnly 总入口直开具体模型列表，保留手工型号和草稿保存契约", async () => {
  const env = setupRuntime();
  env.controller.toggle();
  assert.equal(env.elements.popover.classList.contains("hidden"), true);
  const menu = env.document.body.children[0];
  assert.equal(menu.find("console-model-picker-heading")[0].textContent, "当前配置");
  assert.equal(menu.find("console-model-picker-option").length, 2);
  const manual = menu.find("console-model-picker-option").find((option) =>
    option.dataset.valueKey === modelPickerValueKey({ providerConfigId: "config-a", modelId: "manual" }));
  assert.equal(manual!.getAttribute("aria-selected"), "true");
  menu.find("console-model-picker-option")[1].click();
  await Promise.resolve();
  assert.equal(env.saved[0].model, "model-0");
  assert.equal(env.saved[0].sessionId, "session-a");
  assert.equal(env.state.sessionRuntimeConfigOpen, false);
  assert.equal(env.document.body.children.length, 0);
});

test("运行配置保留速度 root 弹层，模型入口打开共享菜单且 Escape 只返回 root", () => {
  const env = setupRuntime("fast");
  env.controller.toggle();
  assert.equal(env.elements.popover.classList.contains("hidden"), false);
  assert.equal(env.document.body.children.length, 0);
  env.elements.modelButton.click();
  const menu = env.document.body.children[0];
  assert.equal(menu.hidden, false);
  assert.equal(env.elements.rootPanel.classList.contains("hidden"), false);
  menu.fire("keydown", { key: "Escape" });
  assert.equal(env.state.sessionRuntimeConfigOpen, true);
  assert.equal(env.state.sessionRuntimeConfigView, "root");
  assert.equal(env.document.activeElement, env.elements.modelButton);
  env.controller.handleEscape({ key: "Escape" });
  assert.equal(env.state.sessionRuntimeConfigOpen, false);
  assert.equal(env.document.body.children.length, 0);
});

test("运行配置共享列表拒绝过期配置点击；render/close/Escape 与主控制器一致", () => {
  const env = setupRuntime();
  env.controller.toggle();
  const menu = env.document.body.children[0];
  env.setConfig("config-b");
  menu.find("console-model-picker-option")[0].click();
  assert.equal(env.saved.length, 0);
  env.controller.render();
  assert.equal(env.state.sessionRuntimeConfigOpen, false);
  env.controller.toggle();
  assert.equal(env.controller.handleScroll({ target: env.document.body.children[0].find("console-model-picker-list")[0] }), false);
  assert.equal(env.controller.handlePointerDown({ target: env.document.body.children[0] }), false);
  assert.equal(env.controller.handleEscape({ key: "Escape" }), true);
  assert.equal(env.document.body.children.length, 0);
  env.controller.toggle();
  env.controller.close({ render: false });
  assert.equal(env.document.body.children.length, 0);
});

test("65 份配置、65000 型号：搜索完整目录且渲染预算保持 60", (context) => {
  const catalog = Array.from({ length: 65 }, (_, i) => provider(`config-${i}`, 1000));
  const start = performance.now();
  const groups = buildModelPickerGroups(catalog);
  const buildMs = performance.now() - start;
  const searchStart = performance.now();
  const page = filterModelPickerGroups(groups, "model-");
  const searchMs = performance.now() - searchStart;
  assert.equal(page.total, 65000);
  assert.equal(page.visibleCount, 60);
  assert.equal(filterModelPickerGroups(groups, "config-64 model-999").total, 1);
  // 默认折叠只展开当前配置：首屏为 65 个标题加当前配置前 60 项。
  const collapsedStart = performance.now();
  const collapsed = filterModelPickerGroups(groups, "", MODEL_PICKER_PAGE_SIZE, new Set(["config-3"]));
  const collapsedMs = performance.now() - collapsedStart;
  assert.equal(collapsed.groups.length, 65);
  assert.equal(collapsed.visibleCount, 60);
  assert.equal(collapsed.total, 1000);
  context.diagnostic(`65×1000：构造 ${buildMs.toFixed(1)}ms，全文过滤 ${searchMs.toFixed(1)}ms，折叠首屏 ${collapsedMs.toFixed(1)}ms，首屏 65 标题 + 60 项`);
});


test("Antigravity 显示 CLI 模型，空目录仍可选择 Provider 默认", () => {
  const provider = { providerConfigId: "agy", label: "Antigravity CLI", defaultModelSource: "runtime-default",
    capabilities: { runtimeConfig: { model: true } }, models: [{ id: "model-a", label: "Model A" }] };
  assert.deepEqual(buildModelPickerGroups([provider])[0].options.map(item => item.modelId), ["model-a"]);
  assert.deepEqual(buildModelPickerGroups([{ ...provider, models: [] }])[0].options.map(item => item.modelId), [""]);
});

test("一体化模式（unified）渲染品牌图标、行内推理等级与内置滑块，选模型保持展开并可连续切换推理", () => {
  const document = new FakeDocument();
  const anchor = document.createElement("button");
  const popover = document.createElement("div");
  const catalog = [
    {
      providerConfigId: "agy",
      provider: "antigravity",
      label: "Antigravity",
      models: [
        { id: "gemini-4-neon", label: "Gemini 4 Neon", supportedReasoningEfforts: ["low", "medium", "high"], reasoning: { defaultEffort: "high" } },
        { id: "claude-opus-5-5", label: "Claude Opus 5.5", supportedReasoningEfforts: ["low", "medium", "high", "ultra"], reasoning: { defaultEffort: "medium" } },
      ],
    },
    provider("other", 2, "Other"),
  ];
  let selection = { providerConfigId: "agy", modelId: "gemini-4-neon" };
  let effort = "high";
  let fast = false;
  const picker = createModelPicker({
    anchor,
    popover,
    unified: true,
    expandSelectedGroup: true,
    keepOpenOnSelect: true,
    getCatalog: () => catalog,
    getSelection: () => selection,
    getReasoning: () => ({
      options: [
        { value: "low", label: "低 Low" },
        { value: "medium", label: "中 Medium" },
        { value: "high", label: "高 High" },
        { value: "ultra", label: "超高 Ultra" },
      ],
      value: effort,
      showSpeed: true,
      fastEnabled: fast,
    }),
    onSelect: (next: { providerConfigId: string; modelId: string }) => { selection = next; },
    onSelectReasoning: (val: string) => { effort = val; picker.render(); },
    onToggleFast: (val: boolean) => { fast = val; picker.render(); },
  });

  picker.open();
  assert.equal(popover.classList.contains("is-unified"), true);
  // expandSelectedGroup=true 自动展开当前选中的 agy 分组
  const toggles = popover.find("console-model-picker-group-toggle");
  assert.equal(toggles[0].getAttribute("aria-expanded"), "true");
  assert.equal(toggles[1].getAttribute("aria-expanded"), "false");
  // 模型行带品牌图标和行内推理标签
  assert.equal(popover.find("console-model-picker-brand-icon").length, 2);
  assert.equal(popover.find("console-model-picker-effort-tag").length, 2);
  // 底部推理等级滑块与快速开关渲染完整
  assert.equal(popover.find("console-model-picker-effort-stop").length, 4);
  assert.equal(popover.find("console-model-picker-reasoning-value")[0].textContent, "High");

  // 切换模型后仍保持浮层展开，方便紧接着调推理等级
  const claudeOpt = popover.find("console-model-picker-option").find((o) => o.textContent.includes("Claude Opus") || o.find("console-model-picker-label")[0]?.textContent === "Claude Opus 5.5");
  claudeOpt!.click();
  assert.equal(selection.modelId, "claude-opus-5-5");
  assert.equal(popover.hidden, false);

  // 点击 Ultra 档位与 Fast 开关
  const ultraStop = popover.find("console-model-picker-effort-stop")[3];
  ultraStop.fire("click", { detail: 0 });
  assert.equal(effort, "ultra");
  assert.equal(popover.find("console-model-picker-reasoning-value")[0].textContent, "Ultra");

  popover.find("console-model-picker-fast-chip")[0].click();
  assert.equal(fast, true);
  picker.destroy();
});

test("已有会话 unifiedPicker=true 在异步保存期间不误关浮层，且切换到支持 Fast 的模型后显示 Fast 开关", async () => {
  const document = new FakeDocument();
  const elements = Object.fromEntries(["button", "summary", "popover", "rootPanel",
    "modelButton", "modelValue", "reasoningValue"].map((name) => [name, document.createElement("div")]));
  let session: any = { id: "s1", provider: "codex", providerConfigId: "cfg-codex", modelOverride: "gpt-6.2-sol", reasoningEffort: "medium", serviceTier: "" };
  const models = [
    { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", supportedReasoningEfforts: ["low", "medium", "high"], supportedServiceTiers: [] },
    { id: "gpt-6.1-sol", label: "GPT-6.1 Sol", supportedReasoningEfforts: ["low", "medium", "high"], supportedServiceTiers: ["fast"] },
  ];
  const state: any = { selectedSessionId: session.id, sessions: [session] };
  let resolveRequest: ((val: any) => void) | null = null;
  const controller = createConsoleSessionRuntimeConfigController({
    state,
    elements,
    unifiedPicker: true,
    getSelectedSession: () => session,
    getSessionModels: () => models,
    getProviderCatalog: () => ({ provider: "codex", providerConfigId: "cfg-codex", label: "Codex", defaultModel: "gpt-6.1-sol", models }),
    getProviderCapabilities: () => ({ provider: "codex" }),
    requestJson: (_url: string, init: any) => new Promise((resolve) => {
      const body = JSON.parse(init.body);
      resolveRequest = () => {
        session = {
          ...session,
          modelOverride: body.model ?? session.modelOverride,
          reasoningEffort: body.reasoningEffort ?? session.reasoningEffort,
          serviceTier: body.serviceTier ?? session.serviceTier,
        };
        resolve({ session });
      };
    }),
    upsertSession: (next: any) => { session = next; },
    notify: () => {},
    renderShell: () => controller.render(),
    documentRef: document,
    requestFrame: (cb: () => void) => cb(),
  });

  controller.toggle();
  const menu = document.body.children[0];
  assert.ok(menu && !menu.hidden, "应直接打开一体化浮层");
  // 当前 gpt-6.2-sol 不支持 Fast
  assert.equal(menu.find("console-model-picker-fast-chip").length, 0);

  // 点击支持 Fast 的 gpt-6.1-sol：异步请求未完成期间（saving=true），浮层不能被误关，且立即展示 Fast 按钮
  const solOption = menu.find("console-model-picker-option").find((opt) => opt.find("console-model-picker-label")[0]?.textContent === "GPT-6.1 Sol");
  solOption!.click();
  assert.equal(state.sessionRuntimeConfigSaving, true);
  assert.equal(menu.hidden, false, "保存期间不应关闭一体化浮层");
  assert.equal(menu.find("console-model-picker-fast-chip").length, 1, "切换到支持 Fast 的模型后应立即渲染 Fast 开关");

  resolveRequest!({});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(state.sessionRuntimeConfigSaving, false);
  assert.equal(menu.hidden, false);

  // 点击开启 Fast
  menu.find("console-model-picker-fast-chip")[0].click();
  resolveRequest!({});
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(session.serviceTier, "fast");
});
