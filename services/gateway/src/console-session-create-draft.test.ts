import assert from "node:assert/strict";
import test from "node:test";
import {
  CREATE_DRAFT_FIELD_KEYS,
  beginCreateDraftSubmission,
  createSessionCreateDraft,
  finishCreateDraftSubmission,
  invalidateCreateDraftSubmission,
  isCreateDraftDirty,
  isCurrentCreateDraftSubmission,
  normalizeCreateDraftFields,
  reconcileCreateDraftDefaults,
  snapshotCreateDraft,
  updateCreateDraft,
} from "./console-assets/console-session-create-draft.js";

const fields = {
  prompt: "  写代码\n\n    缩进保留  ",
  workspacePath: "/workspace/project",
  sessionType: "development",
  provider: "config:provider-a",
  model: "model-a",
  permission: "workspace-write",
  reasoning: "high",
  speed: "fast",
  agentPreset: "default",
};

test("新建草稿规范九个字段并保留正文空白，隔离输入对象", () => {
  assert.deepEqual(CREATE_DRAFT_FIELD_KEYS, Object.keys(fields));
  const source = { ...fields, unknown: "不保存" };
  const draft = createSessionCreateDraft(source);
  assert.deepEqual(draft.fields, fields);
  assert.equal(isCreateDraftDirty(draft), false);
  source.prompt = "外部变化";
  assert.equal(draft.fields.prompt, fields.prompt);
  assert.equal(draft.submissionToken, null);
  const normalized = normalizeCreateDraftFields({ sessionType: "unknown", model: 123, provider: {} });
  assert.equal(normalized.sessionType, "development");
  assert.equal(normalized.model, "");
  assert.equal(normalized.provider, "");
  assert.equal(normalizeCreateDraftFields(null).prompt, "");
  assert.equal(normalizeCreateDraftFields({ sessionType: "assistant" }).sessionType, "assistant");
});

test("表单快照完整且冻结，后续字段变更不会污染提交快照", () => {
  const draft = createSessionCreateDraft(fields);
  const snapshot = snapshotCreateDraft(draft);
  assert.deepEqual(snapshot, fields);
  assert.notEqual(snapshot, draft.fields);
  assert.equal(Object.isFrozen(snapshot), true);
  updateCreateDraft(draft, { prompt: "新的需求", workspacePath: "/other" });
  assert.equal(snapshot.prompt, fields.prompt);
  assert.equal(snapshot.workspacePath, fields.workspacePath);
  assert.equal(draft.fields.provider, fields.provider);
  assert.equal(draft.fields.prompt, "新的需求");
});

test("每个表单字段均参与脏检测，恢复初始值后清除脏标记", () => {
  for (const key of CREATE_DRAFT_FIELD_KEYS) {
    const draft = createSessionCreateDraft(fields);
    const value = key === "sessionType" ? "assistant" : `${fields[key as keyof typeof fields]} changed`;
    updateCreateDraft(draft, { [key]: value });
    assert.equal(isCreateDraftDirty(draft), true, key);
    updateCreateDraft(draft, { [key]: fields[key as keyof typeof fields] });
    assert.equal(isCreateDraftDirty(draft), false, key);
  }
  const draft = createSessionCreateDraft();
  updateCreateDraft(draft, { prompt: " " });
  assert.equal(isCreateDraftDirty(draft), true);
  assert.equal(isCreateDraftDirty(null), false);
});

test("异步目录补齐默认值不把空草稿变脏，用户正文及设置仍受保护", () => {
  const draft = createSessionCreateDraft({ provider: "codex" });
  const defaults = { ...draft.fields, provider: "config:provider-a", permission: "ask" };
  reconcileCreateDraftDefaults(draft, draft.fields, defaults);
  assert.equal(isCreateDraftDirty(draft), false);

  const edited = { ...defaults, prompt: " ", model: "model-b" };
  updateCreateDraft(draft, edited);
  reconcileCreateDraftDefaults(draft, edited, { ...edited, agentPreset: "default" });
  assert.equal(isCreateDraftDirty(draft), true);
  assert.equal(draft.initialFields.prompt, "");
  assert.equal(draft.initialFields.model, "");
  assert.equal(draft.initialFields.agentPreset, "default");
  updateCreateDraft(draft, { prompt: "", model: "" });
  assert.equal(isCreateDraftDirty(draft), false);

  const next = { ...draft.fields, provider: "config:provider-b" };
  reconcileCreateDraftDefaults(draft, next, { ...next, reasoning: "high" });
  assert.equal(isCreateDraftDirty(draft), true);
  assert.equal(draft.initialFields.provider, "config:provider-a");
});

test("提交期间的默认值同步不改变锁定草稿", () => {
  const draft = createSessionCreateDraft(fields);
  beginCreateDraftSubmission(draft);
  reconcileCreateDraftDefaults(draft, fields, { ...fields, provider: "other" });
  assert.deepEqual(draft.fields, fields);
  assert.deepEqual(draft.initialFields, fields);
});

test("提交令牌拒绝双击且锁定完整快照，结束不清除用户输入", () => {
  const draft = createSessionCreateDraft(fields);
  const token = beginCreateDraftSubmission(draft)!;
  assert.equal(Object.isFrozen(token), true);
  assert.deepEqual(token.snapshot, fields);
  assert.equal(isCurrentCreateDraftSubmission(draft, token), true);
  assert.equal(beginCreateDraftSubmission(draft), null);
  updateCreateDraft(draft, { prompt: "提交期间继续编辑" });
  assert.equal(token.snapshot.prompt, fields.prompt);
  assert.equal(isCurrentCreateDraftSubmission(draft, token), true);
  assert.equal(finishCreateDraftSubmission(draft, token), true);
  assert.equal(draft.fields.prompt, "提交期间继续编辑");
  assert.equal(draft.submissionToken, null);
  assert.equal(finishCreateDraftSubmission(draft, token), false);
});

test("失败重试后旧响应及 finally 不影响新提交", () => {
  const draft = createSessionCreateDraft(fields);
  const first = beginCreateDraftSubmission(draft)!;
  assert.equal(finishCreateDraftSubmission(draft, first), true);
  updateCreateDraft(draft, { model: "model-b" });
  const retry = beginCreateDraftSubmission(draft)!;
  assert.notEqual(first, retry);
  assert.equal(retry.snapshot.model, "model-b");
  assert.equal(isCurrentCreateDraftSubmission(draft, first), false);
  assert.equal(finishCreateDraftSubmission(draft, first), false);
  assert.equal(draft.submissionToken, retry);
  assert.equal(isCurrentCreateDraftSubmission(draft, retry), true);
});

test("关闭或重建隔离旧令牌，复制令牌不能冒充新请求", () => {
  const original = createSessionCreateDraft(fields);
  const token = beginCreateDraftSubmission(original)!;
  const reopened = createSessionCreateDraft(fields);
  const next = beginCreateDraftSubmission(reopened)!;
  assert.equal(isCurrentCreateDraftSubmission(reopened, token), false);
  assert.equal(finishCreateDraftSubmission(reopened, token), false);
  assert.equal(isCurrentCreateDraftSubmission(reopened, { ...next }), false);
  invalidateCreateDraftSubmission(original);
  assert.equal(isCurrentCreateDraftSubmission(original, token), false);
  assert.equal(finishCreateDraftSubmission(original, token), false);
  assert.equal(isCurrentCreateDraftSubmission(reopened, next), true);
  assert.equal(original.fields.prompt, fields.prompt);
  const restarted = beginCreateDraftSubmission(original)!;
  assert.equal(finishCreateDraftSubmission(original, token), false);
  assert.equal(isCurrentCreateDraftSubmission(original, restarted), true);
});
