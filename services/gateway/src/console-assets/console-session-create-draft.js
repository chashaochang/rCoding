// 草稿只保存表单值，不依赖 DOM、网络或正式会话；字段固定为九项。
export const CREATE_DRAFT_FIELD_KEYS = Object.freeze([
  "prompt", "workspacePath", "sessionType", "provider", "model",
  "permission", "reasoning", "speed", "agentPreset",
]);

const submissionOwners = new WeakMap();

export function normalizeCreateDraftFields(value = {}) {
  const fields = {};
  for (const key of CREATE_DRAFT_FIELD_KEYS) {
    fields[key] = typeof value?.[key] === "string" ? value[key] : "";
  }
  fields.sessionType = fields.sessionType === "assistant" ? "assistant" : "development";
  // 正文中的首尾空白与缩进属于用户输入，快照与脏检测均不可 trim。
  return fields;
}

export function createSessionCreateDraft(initialFields = {}) {
  const fields = normalizeCreateDraftFields(initialFields);
  return {
    fields,
    initialFields: Object.freeze({ ...fields }),
    submissionToken: null,
  };
}

export function snapshotCreateDraft(draft) {
  return Object.freeze(normalizeCreateDraftFields(draft?.fields));
}

export function updateCreateDraft(draft, patch = {}) {
  draft.fields = normalizeCreateDraftFields({ ...draft.fields, ...patch });
  return draft.fields;
}

export function reconcileCreateDraftDefaults(draft, before, after) {
  if (!draft || draft.submissionToken) return;
  const previous = normalizeCreateDraftFields(before);
  const next = normalizeCreateDraftFields(after);
  const baseline = normalizeCreateDraftFields(draft.initialFields);
  // 仅吸收本次渲染自动补齐的默认值；用户已经改过的字段仍以原始值判断是否需要确认。
  for (const key of CREATE_DRAFT_FIELD_KEYS) {
    if (previous[key] === baseline[key]) baseline[key] = next[key];
  }
  draft.initialFields = Object.freeze(baseline);
  draft.fields = next;
}

export function isCreateDraftDirty(draft) {
  if (!draft) return false;
  const fields = normalizeCreateDraftFields(draft.fields);
  const initialFields = normalizeCreateDraftFields(draft.initialFields);
  return CREATE_DRAFT_FIELD_KEYS.some((key) => fields[key] !== initialFields[key]);
}

export function beginCreateDraftSubmission(draft) {
  if (!draft || draft.submissionToken) return null;
  const token = Object.freeze({ snapshot: snapshotCreateDraft(draft) });
  submissionOwners.set(token, draft);
  draft.submissionToken = token;
  return token;
}

export function isCurrentCreateDraftSubmission(draft, token) {
  // 对象身份隔离不同草稿及重试；旧请求的 finally 不得释放新请求的锁。
  return Boolean(draft && token && submissionOwners.get(token) === draft
    && draft.submissionToken === token);
}

export function finishCreateDraftSubmission(draft, token) {
  if (!isCurrentCreateDraftSubmission(draft, token)) return false;
  draft.submissionToken = null;
  submissionOwners.delete(token);
  return true;
}

export function invalidateCreateDraftSubmission(draft) {
  if (!draft) return;
  if (draft.submissionToken) submissionOwners.delete(draft.submissionToken);
  draft.submissionToken = null;
}
