import assert from "node:assert/strict";
import test from "node:test";
import { createWorkspaceGitView } from "./console-assets/console-workspace-git-view.js";

class Node {
  className = "";
  textContent = "";
  children: Node[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Function[]>();
  classes = new Set<string>();
  owner: Node | null = null;
  top = 0;
  scrollHeight = 1000;
  clientHeight = 200;
  classList = {
    toggle: (name: string, force: boolean) => force ? this.classes.add(name) : this.classes.delete(name),
  };
  // 隐藏列表没有布局盒：读取scrollTop为0，不能在隐藏时恢复可见滚动位置。
  get scrollTop() { return this.owner?.classes.has("hidden") ? 0 : this.top; }
  set scrollTop(value: number) { this.top = this.owner?.classes.has("hidden") ? 0 : value; }
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.children = nodes; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  addEventListener(name: string, listener: Function) {
    this.listeners.set(name, [...(this.listeners.get(name) ?? []), listener]);
  }
  fire(name: string, event: any = {}) { for (const listener of this.listeners.get(name) ?? []) listener(event); }
  focus() {}
}

function fixture() {
  const elements: Record<string, any> = {};
  for (const name of ["summary", "refresh", "filesTab", "historyTab", "filesSection", "historySection",
    "filesList", "historyList", "filesContent", "historyContent", "filesMessage", "historyMessage", "filesMore", "historyMore"]) {
    elements[name] = new Node();
  }
  elements.filesList.owner = elements.filesSection;
  elements.historyList.owner = elements.historySection;
  const data = (path: string) => ({
    active: true, workspacePath: path,
    files: { state: "repository", entries: [{ path: "a.ts", indexStatus: "M", worktreeStatus: " " }], counts: {} },
    history: { state: "repository", entries: [{ hash: "a", shortHash: "a", subject: "提交", author: "作者" }] },
  });
  let current: any = data("/repo-a");
  let refresh = 0;
  let more = 0;
  let created = 0;
  const view = createWorkspaceGitView({
    document: { createElement: () => { created++; return new Node(); } },
    elements, controller: { getView: () => current, refresh: () => refresh++, loadMore: () => more++ },
    t: (value: string) => value,
    tf: (value: string, args: any) => value.replace("{count}", args.count).replace("{time}", args.time),
    formatDateTime: () => "--", getLocale: () => "zh",
  });
  return { elements, view, data, set: (value: any) => current = value, get: () => current,
    counts: () => ({ refresh, more, created }) };
}

test("Git工作区切换在显示对应页签后恢复历史位置，两个列表独立记忆", () => {
  const f = fixture();
  const original = f.get();
  f.view.render();
  f.elements.filesList.scrollTop = 120;
  f.elements.historyTab.fire("click");
  f.elements.historyList.scrollTop = 350;
  f.elements.historyList.fire("scroll");
  f.set(f.data("/repo-b"));
  f.view.render();
  f.set(original);
  f.view.render();
  assert.equal(f.elements.historyTab.attributes.get("aria-selected"), "true");
  assert.equal(f.elements.historyList.scrollTop, 350);
  f.elements.filesTab.fire("click");
  assert.equal(f.elements.filesList.scrollTop, 120);
  f.elements.historyTab.fire("click");
  assert.equal(f.elements.historyList.scrollTop, 350);
});

test("Git相同数据重复渲染不创建新列表DOM，刷新失败重试走刷新而非无效分页", () => {
  const f = fixture();
  f.view.render();
  const created = f.counts().created;
  for (let i = 0; i < 1000; i++) f.view.render();
  assert.equal(f.counts().created, created);
  f.set({ ...f.get(), filesError: "刷新失败", filesErrorMore: false });
  f.view.render();
  f.elements.filesMore.fire("click");
  assert.deepEqual(f.counts(), { refresh: 1, more: 0, created });
});

test("Git程序滚动不加载，真实向下滚动一次只触发一页，关闭后不读取", () => {
  const f = fixture();
  f.view.render();
  f.elements.filesList.scrollTop = 650;
  f.elements.filesList.fire("scroll");
  assert.equal(f.counts().more, 0);
  f.elements.filesList.fire("wheel", { deltaY: 50 });
  f.elements.filesList.scrollTop = 700;
  f.elements.filesList.fire("scroll");
  f.elements.filesList.scrollTop = 740;
  f.elements.filesList.fire("scroll");
  assert.equal(f.counts().more, 1);
  f.set({ ...f.get(), active: false });
  f.elements.filesList.fire("wheel", { deltaY: 100 });
  f.elements.filesList.scrollTop = 780;
  f.elements.filesList.fire("scroll");
  assert.equal(f.counts().more, 1);
});
