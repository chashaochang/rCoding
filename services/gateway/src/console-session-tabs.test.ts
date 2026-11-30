import assert from "node:assert/strict";
import test from "node:test";
import {
  CREATE_DRAFT_TAB_ID,
  closeSessionTab,
  createSessionTabsState,
  isCreateDraftTab,
  isProtectedSessionTab,
  openCreateDraftTab,
  openSessionTab,
  replaceCreateDraftTab,
  saveSessionTabPreference,
  sessionTabPreferenceValue,
  shouldMaskInitialSessionRestore,
} from "./console-assets/console-session-tabs.js";

function fillTabs(status = "completed") {
  const tabs = createSessionTabsState();
  for (let index = 0; index < 5; index += 1) {
    openSessionTab(tabs, { id: `session-${index}`, status }, index);
  }
  return tabs;
}

test("详情默认打开，手动收起只影响本标签，恢复时不触发文件或 Git 读取", () => {
  const tabs = createSessionTabsState();
  const a = openSessionTab(tabs, { id: "a" }).tab!;
  assert.equal(a.sidePanel, "details");
  a.sidePanel = null;
  const b = openSessionTab(tabs, { id: "b" }).tab!;
  assert.equal(b.sidePanel, "details");
  b.sidePanel = "git";
  assert.equal(openSessionTab(tabs, { id: "a" }).tab!.sidePanel, null);
  assert.equal(openCreateDraftTab(tabs).tab!.sidePanel, null);
  const value = sessionTabPreferenceValue(tabs);
  assert.deepEqual(value.closedDetails, ["a"]);
  const restored = createSessionTabsState({ getItem: () => JSON.stringify(value) });
  assert.equal(restored.byId.get("a")!.sidePanel, null);
  assert.equal(restored.byId.get("b")!.sidePanel, "details");
  closeSessionTab(restored, "a");
  assert.equal(openSessionTab(restored, { id: "a" }).tab!.sidePanel, "details");
});

test("新建草稿拥有显式身份且复用同一实例，不伪造会话", () => {
  const tabs = createSessionTabsState();
  const opened = openCreateDraftTab(tabs, 10);
  assert.equal(opened.ok, true);
  assert.equal(opened.created, true);
  const draft = opened.tab!;
  assert.equal(draft.id, CREATE_DRAFT_TAB_ID);
  assert.equal(draft.kind, "draft");
  assert.equal(draft.session, null);
  assert.equal(draft.loaded, true);
  assert.equal(draft.socket, null);
  assert.equal(draft.loading, false);
  assert.ok(draft.createDraft);
  assert.equal(isCreateDraftTab(draft), true);
  assert.equal(isProtectedSessionTab(draft), true);
  draft.createDraft.fields.prompt = "保留正文";
  openSessionTab(tabs, { id: "normal", status: "completed" });
  const reused = openCreateDraftTab(tabs, 30);
  assert.equal(reused.created, false);
  assert.equal(reused.tab, draft);
  assert.equal(reused.tab!.createDraft.fields.prompt, "保留正文");
  assert.equal(draft.lastActiveAt, 30);
  assert.equal(tabs.activeId, draft.id);
  assert.equal(tabs.order.length, 2);
  assert.equal(reused.evictedTab, null);
});

test("打开 250 个标签与新建草稿不会淘汰原有内容，保存恢复不截断", () => {
  const tabs = fillTabs("running");
  const first = tabs.byId.get("session-0")!;
  Object.assign(first, { draft: "未发送", pendingAttachments: [{ name: "a.png" }],
    pendingWorkspaceFileRefs: [{ path: "a.ts" }], imageFeedback: { text: "标注" } });
  const draft = openCreateDraftTab(tabs).tab!;
  draft.createDraft.fields.prompt = "新建内容";
  for (let i = 5; i < 250; i++) {
    const opened = openSessionTab(tabs, { id: `session-${i}`, status: "running" });
    assert.equal(opened.ok, true);
    assert.equal(opened.evictedTab, null);
  }
  assert.equal(tabs.order.length, 251);
  assert.equal(tabs.byId.get("session-0"), first);
  assert.equal(first.draft, "未发送");
  assert.equal(first.pendingAttachments.length, 1);
  assert.equal(first.pendingWorkspaceFileRefs.length, 1);
  assert.equal(first.imageFeedback.text, "标注");
  assert.equal(openCreateDraftTab(tabs).tab, draft);
  assert.equal(draft.createDraft.fields.prompt, "新建内容");
  openSessionTab(tabs, { id: "session-249" });
  let saved = "";
  saveSessionTabPreference({ setItem(_key: string, value: string) { saved = value; } }, tabs);
  const restored = createSessionTabsState({ getItem() { return saved; } });
  assert.equal(restored.order.length, 250);
  assert.equal(restored.activeId, "session-249");
  assert.ok(restored.order.includes("session-0"));
  assert.ok([...restored.byId.values()].every(tab => !tab.loaded && tab.socket === null));
  closeSessionTab(restored, "session-249");
  assert.equal(restored.activeId, "session-248");
  assert.equal(restored.order.length, 249);
});

test("正式会话新增 kind，兼容已有无 kind 实例并拒绝草稿 ID", () => {
  const tabs = createSessionTabsState();
  const tab = openSessionTab(tabs, { id: "legacy" }).tab!;
  assert.equal(tab.kind, "session");
  delete (tab as { kind?: string }).kind;
  tab.draft = "未发送";
  const reused = openSessionTab(tabs, { id: " legacy ", status: "running" });
  assert.equal(reused.tab, tab);
  assert.equal(tab.kind, "session");
  assert.equal(tab.draft, "未发送");
  assert.equal(reused.created, false);
  assert.equal(reused.evictedTab, null);
  const draft = openCreateDraftTab(tabs).tab!;
  assert.equal(openSessionTab(tabs, { id: ` ${CREATE_DRAFT_TAB_ID} ` }).ok, false);
  assert.equal(draft.session, null);
});

test("提交成功在原位转换正式标签，当前草稿才切换激活", () => {
  for (const background of [false, true]) {
    const tabs = createSessionTabsState();
    openSessionTab(tabs, { id: "before" });
    const draft = openCreateDraftTab(tabs).tab!;
    openSessionTab(tabs, { id: "after" });
    if (!background) tabs.activeId = draft.id;
    const result = replaceCreateDraftTab(tabs, draft, { id: "created", status: "starting" }, 50);
    assert.equal(result.ok, true);
    assert.equal(result.created, true);
    assert.equal(result.tab!.kind, "session");
    assert.equal(result.tab!.sidePanel, "details");
    assert.equal(result.tab!.loaded, false);
    assert.equal(result.tab!.session.id, "created");
    assert.deepEqual(tabs.order, ["before", "created", "after"]);
    assert.equal(tabs.activeId, background ? "after" : "created");
    assert.equal(tabs.byId.has(draft.id), false);
    assert.equal(result.evictedTab, null);
  }
});

test("关闭后重新创建的草稿不会被旧提交响应覆盖", () => {
  const tabs = createSessionTabsState();
  const oldDraft = openCreateDraftTab(tabs).tab!;
  closeSessionTab(tabs, oldDraft.id);
  assert.equal(replaceCreateDraftTab(tabs, oldDraft, { id: "late" }).reason, "stale");
  const newDraft = openCreateDraftTab(tabs).tab!;
  assert.notEqual(oldDraft, newDraft);
  assert.equal(replaceCreateDraftTab(tabs, oldDraft, { id: "late" }).reason, "stale");
  assert.equal(tabs.byId.get(CREATE_DRAFT_TAB_ID), newDraft);
  assert.equal(tabs.activeId, newDraft.id);
  assert.equal(tabs.byId.has("late"), false);
  assert.equal(replaceCreateDraftTab(tabs, newDraft, { id: CREATE_DRAFT_TAB_ID }).reason, "invalid");
  assert.equal(replaceCreateDraftTab(tabs, newDraft, { id: " " }).reason, "invalid");
});

test("已存在正式会话去重到草稿位置且保留缓存、输入与连接", () => {
  for (const existingFirst of [false, true]) {
    const tabs = createSessionTabsState();
    if (existingFirst) openSessionTab(tabs, { id: "created" });
    openSessionTab(tabs, { id: "before" });
    const draft = openCreateDraftTab(tabs).tab!;
    openSessionTab(tabs, { id: "after" });
    if (!existingFirst) openSessionTab(tabs, { id: "created" });
    openSessionTab(tabs, { id: "last" });
    const existing = tabs.byId.get("created")!;
    existing.draft = "另有输入";
    existing.loaded = true;
    existing.lastActiveAt = 123;
    const result = replaceCreateDraftTab(tabs, draft, { id: "created", title: "已创建" }, 500);
    assert.equal(result.created, false);
    assert.equal(result.tab, existing);
    assert.equal(existing.draft, "另有输入");
    assert.equal(existing.loaded, true);
    assert.equal(existing.lastActiveAt, 123);
    assert.deepEqual(tabs.order, ["before", "created", "after", "last"]);
    assert.equal(tabs.activeId, "last");
    assert.equal(tabs.byId.size, 4);
  }
});

test("草稿不持久化且恢复拒绝其保留 ID，恢复遮罩忽略草稿", () => {
  const tabs = createSessionTabsState();
  openSessionTab(tabs, { id: "saved" });
  const draft = openCreateDraftTab(tabs).tab!;
  draft.createDraft.fields.prompt = "不可持久化";
  assert.deepEqual(sessionTabPreferenceValue(tabs), { order: ["saved"], activeId: "saved" });
  assert.equal(shouldMaskInitialSessionRestore(tabs, true), false);
  let saved = "";
  saveSessionTabPreference({ setItem(_key: string, value: string) { saved = value; } }, tabs);
  assert.equal(saved.includes(CREATE_DRAFT_TAB_ID), false);
  assert.equal(saved.includes("不可持久化"), false);
  const restored = createSessionTabsState({
    getItem() { return JSON.stringify({ order: [CREATE_DRAFT_TAB_ID, "saved"], activeId: CREATE_DRAFT_TAB_ID }); },
  });
  assert.deepEqual(restored.order, ["saved"]);
  assert.equal(restored.activeId, "saved");
  assert.equal(restored.byId.get("saved")!.kind, "session");
  assert.equal(shouldMaskInitialSessionRestore(restored, true), true);
  assert.equal(shouldMaskInitialSessionRestore(restored, false), false);
  closeSessionTab(tabs, "saved");
  assert.deepEqual(sessionTabPreferenceValue(tabs), { order: [], activeId: "" });
});
