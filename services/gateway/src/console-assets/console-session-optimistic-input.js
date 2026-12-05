import {
  messageContextSignature,
  normalizeMessageAttachments,
  normalizeMessageWorkspaceFileRefs,
} from "./console-session-message-context.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { mergeSessionEventEntries } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";


const OPTIMISTIC_SESSION_INPUT_ID = "optimisticSessionInputId";

function normalizedUserInput(message) {
  if (message?.type !== "session-user-input") {
    return null;
  }
  const payload = message.payload || {};
  return {
    sessionId: String(message.sessionId || payload.sessionId || ""),
    // 首尾空白也参与匹配，避免把格式不同的两条输入误当作同一条回执。
    prompt: String(payload.prompt || ""),
    attachments: normalizeMessageAttachments(payload.attachments),
    workspaceFileRefs: normalizeMessageWorkspaceFileRefs(
      payload.workspaceFileRefs,
    ),
  };
}

function userInputSignature(message) {
  const normalized = normalizedUserInput(message);
  if (!normalized?.sessionId || !normalized.prompt.trim()) {
    return "";
  }
  return JSON.stringify({
    sessionId: normalized.sessionId,
    prompt: normalized.prompt,
    context: messageContextSignature(normalized),
  });
}

function entryTimestamp(entry) {
  const timestamp = Date.parse(entry?.message?.timestamp || "");
  return Number.isFinite(timestamp) ? timestamp : Number.MAX_SAFE_INTEGER;
}

export function isOptimisticSessionInputEntry(entry) {
  return Boolean(entry?.[OPTIMISTIC_SESSION_INPUT_ID]);
}

export function createOptimisticSessionInputEntry(input) {
  const attachments = normalizeMessageAttachments(input.attachments);
  const workspaceFileRefs = normalizeMessageWorkspaceFileRefs(
    input.workspaceFileRefs,
  );
  return {
    [OPTIMISTIC_SESSION_INPUT_ID]: input.id,
    message: {
      type: "session-user-input",
      sessionId: input.sessionId,
      timestamp: input.timestamp || new Date().toISOString(),
      payload: {
        sessionId: input.sessionId,
        prompt: input.prompt,
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(workspaceFileRefs.length > 0 ? { workspaceFileRefs } : {}),
      },
    },
  };
}

export function updateOptimisticSessionInputAttachments(
  entries,
  optimisticInputId,
  attachments,
) {
  const normalizedAttachments = normalizeMessageAttachments(attachments);
  return entries.map((entry) => {
    if (entry?.[OPTIMISTIC_SESSION_INPUT_ID] !== optimisticInputId) {
      return entry;
    }
    const payload = entry.message?.payload || {};
    return {
      ...entry,
      message: {
        ...entry.message,
        payload: {
          ...payload,
          ...(normalizedAttachments.length > 0
            ? { attachments: normalizedAttachments }
            : {}),
        },
      },
    };
  });
}

export function removeOptimisticSessionInput(entries, optimisticInputId) {
  return entries.filter(
    (entry) => entry?.[OPTIMISTIC_SESSION_INPUT_ID] !== optimisticInputId,
  );
}

export function reconcileOptimisticSessionInput(entries, message) {
  const signature = userInputSignature(message);
  if (!signature) {
    return { entries: [...entries], matched: false };
  }

  const optimisticIndex = entries.findIndex(
    (entry) =>
      isOptimisticSessionInputEntry(entry)
      && userInputSignature(entry.message) === signature,
  );
  if (optimisticIndex < 0) {
    return { entries: [...entries], matched: false };
  }

  const nextEntries = [...entries];
  nextEntries[optimisticIndex] = { message };
  return { entries: nextEntries, matched: true };
}

export function mergeSessionSnapshotWithOptimisticInputs(
  currentEntries,
  snapshotEntries,
) {
  const pendingEntries = currentEntries.filter(isOptimisticSessionInputEntry);
  const remainingPending = [...pendingEntries];

  for (const entry of snapshotEntries) {
    const signature = userInputSignature(entry?.message);
    if (!signature) {
      continue;
    }
    const pendingIndex = remainingPending.findIndex(
      (pendingEntry) => userInputSignature(pendingEntry.message) === signature,
    );
    if (pendingIndex >= 0) {
      remainingPending.splice(pendingIndex, 1);
    }
  }

  return mergeSessionEventEntries(snapshotEntries, remainingPending)
    .map((entry, index) => ({ entry, index, timestamp: entryTimestamp(entry) }))
    .sort(
      (left, right) =>
        left.timestamp - right.timestamp || left.index - right.index,
    )
    .map((item) => item.entry);
}
