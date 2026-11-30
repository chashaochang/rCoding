import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import {
  buildContextMenuTemplate,
  installContextMenu,
} from "../src/context-menu.js";

function fakeContents() {
  const contents = new EventEmitter();
  contents.calls = [];
  contents.destroyed = false;
  contents.isDestroyed = () => contents.destroyed;
  for (const command of ["cut", "copy", "paste", "selectAll"]) {
    contents[command] = () => contents.calls.push(command);
  }
  return contents;
}

test("普通选中文本只显示复制", () => {
  const contents = fakeContents();
  const template = buildContextMenuTemplate({
    selectionText: "选择内容",
    isEditable: false,
    editFlags: { canCopy: true },
  }, contents);

  assert.deepEqual(template.map((item) => item.label), ["复制"]);
  template[0].click();
  assert.deepEqual(contents.calls, ["copy"]);
});

test("编辑区按可用状态显示并执行固定编辑命令", () => {
  const contents = fakeContents();
  const template = buildContextMenuTemplate({
    selectionText: "文本",
    isEditable: true,
    editFlags: {
      canCut: true,
      canCopy: true,
      canPaste: true,
      canSelectAll: true,
    },
  }, contents);

  assert.deepEqual(
    template.map((item) => item.label),
    ["剪切", "复制", "粘贴", "全选"],
  );
  for (const item of template) item.click();
  assert.deepEqual(contents.calls, ["cut", "copy", "paste", "selectAll"]);
});

test("空白选择和不可用编辑动作不生成菜单", () => {
  const contents = fakeContents();

  assert.deepEqual(buildContextMenuTemplate({
    selectionText: "   ",
    isEditable: false,
    editFlags: { canCopy: true },
  }, contents), []);
  assert.deepEqual(buildContextMenuTemplate({
    selectionText: "",
    isEditable: true,
    editFlags: {
      canCut: false,
      canCopy: false,
      canPaste: false,
      canSelectAll: false,
    },
  }, contents), []);
});

test("安装器只在有动作时弹出并可清理监听器", () => {
  const contents = fakeContents();
  const templates = [];
  const uninstall = installContextMenu(contents, {
    popup: (template) => templates.push(template),
  });

  contents.emit("context-menu", {}, {
    selectionText: "",
    isEditable: false,
    editFlags: { canCopy: false },
  });
  assert.equal(templates.length, 0);

  contents.emit("context-menu", {}, {
    selectionText: "选择内容",
    isEditable: false,
    editFlags: { canCopy: true },
  });
  assert.equal(templates.length, 1);
  assert.deepEqual(templates[0].map((item) => item.label), ["复制"]);

  uninstall();
  assert.equal(contents.listenerCount("context-menu"), 0);
});

test("已销毁 webContents 不弹菜单且仍能清理监听器", () => {
  const contents = fakeContents();
  const templates = [];
  const uninstall = installContextMenu(contents, {
    popup: (template) => templates.push(template),
  });
  contents.destroyed = true;

  contents.emit("context-menu", {}, {
    selectionText: "选择内容",
    isEditable: false,
    editFlags: { canCopy: true },
  });
  assert.equal(templates.length, 0);

  uninstall();
  assert.equal(contents.listenerCount("context-menu"), 0);
});

test("命令执行异常不会影响菜单生命周期", () => {
  const contents = fakeContents();
  contents.copy = () => { throw new Error("copy failed"); };
  const template = buildContextMenuTemplate({
    selectionText: "选择内容",
    editFlags: { canCopy: true },
  }, contents);

  assert.doesNotThrow(() => template[0].click());
});
