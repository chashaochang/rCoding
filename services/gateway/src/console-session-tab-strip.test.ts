import assert from "node:assert/strict";
import test from "node:test";

import {
  createSessionTabRenderScheduler,
  reconcileSessionTabStrip,
} from "./console-assets/console-session-tab-strip.js";

interface TabView {
  id: string;
  title: string;
  active?: boolean;
  unreadCount?: number;
}

class FakeTabNode {
  dataset: Record<string, string> = {};
  parentNode: FakeTabContainer | null = null;
  title = "";
  active = false;
  unreadCount = 0;

  remove() {
    this.parentNode?.removeChild(this);
  }
}

class FakeTabContainer {
  children: FakeTabNode[] = [];

  insertBefore(node: FakeTabNode, reference: FakeTabNode | null) {
    const currentIndex = this.children.indexOf(node);
    if (currentIndex >= 0) {
      this.children.splice(currentIndex, 1);
    }
    const referenceIndex = reference ? this.children.indexOf(reference) : -1;
    if (reference && referenceIndex < 0) {
      throw new Error("reference node is not a child");
    }
    const nextIndex = referenceIndex >= 0 ? referenceIndex : this.children.length;
    this.children.splice(nextIndex, 0, node);
    node.parentNode = this;
    return node;
  }

  removeChild(node: FakeTabNode) {
    const index = this.children.indexOf(node);
    if (index >= 0) {
      this.children.splice(index, 1);
      node.parentNode = null;
    }
    return node;
  }
}

function renderTabs(container: FakeTabContainer, views: TabView[]) {
  reconcileSessionTabStrip({
    container,
    views,
    createNode: () => new FakeTabNode(),
    updateNode: (node: FakeTabNode, view: TabView) => {
      node.title = view.title;
      node.active = Boolean(view.active);
      node.unreadCount = Number(view.unreadCount || 0);
    },
  });
}

test("Tab 对账保留同一会话节点身份并原位更新状态", () => {
  const container = new FakeTabContainer();
  renderTabs(container, [
    { id: "session-a", title: "A" },
    { id: "session-b", title: "B", active: true },
  ]);
  const sessionA = container.children[0];
  const sessionB = container.children[1];

  renderTabs(container, [
    { id: "session-b", title: "B updated", unreadCount: 4 },
    { id: "session-a", title: "A", active: true },
  ]);

  assert.equal(container.children[0], sessionB);
  assert.equal(container.children[1], sessionA);
  assert.equal(sessionB.title, "B updated");
  assert.equal(sessionB.unreadCount, 4);
  assert.equal(sessionA.active, true);
});

test("Tab 对账只创建新增节点并移除已关闭会话", () => {
  const container = new FakeTabContainer();
  renderTabs(container, [
    { id: "session-a", title: "A" },
    { id: "session-b", title: "B" },
  ]);
  const sessionB = container.children[1];

  renderTabs(container, [
    { id: "session-b", title: "B" },
    { id: "session-c", title: "C" },
  ]);

  assert.deepEqual(container.children.map((node) => node.dataset.sessionTabKey), [
    "session-b",
    "session-c",
  ]);
  assert.equal(container.children[0], sessionB);
  assert.equal(container.children.length, 2);
});

test("后台高频 Tab 更新在同一动画帧只对账一次并读取最新状态", () => {
  let nextFrameId = 1;
  const callbacks = new Map<number, () => void>();
  const cancelled: number[] = [];
  let views = [{ id: "session-a", title: "A" }];
  const renders: TabView[][] = [];
  const scheduler = createSessionTabRenderScheduler({
    requestFrame: (callback: () => void) => {
      const id = nextFrameId;
      nextFrameId += 1;
      callbacks.set(id, callback);
      return id;
    },
    cancelFrame: (id: number) => {
      cancelled.push(id);
      callbacks.delete(id);
    },
    readViews: () => views,
    render: (nextViews: TabView[]) => renders.push(nextViews),
  });

  scheduler.schedule();
  views = [{ id: "session-a", title: "A2", unreadCount: 2 }];
  scheduler.schedule();
  scheduler.schedule();

  assert.equal(callbacks.size, 1);
  const firstFrame = callbacks.get(1);
  callbacks.delete(1);
  firstFrame?.();
  assert.equal(renders.length, 1);
  assert.equal(renders[0][0].title, "A2");

  scheduler.schedule();
  views = [{ id: "session-a", title: "A3", active: true }];
  scheduler.renderNow();

  assert.deepEqual(cancelled, [2]);
  assert.equal(callbacks.size, 0);
  assert.equal(renders.length, 2);
  assert.equal(renders[1][0].title, "A3");
});
