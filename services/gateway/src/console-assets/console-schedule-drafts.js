import { createScheduleConfigurationEditor, scheduleConfigurationError, scheduleNotificationLabel } from "./console-schedule-runtime.js?v=schedule-provider-20261020-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function createElement(documentRef, tagName, className = "", content = "") {
  const node = documentRef.createElement(tagName);
  if (className) node.className = className;
  if (content !== "") node.textContent = content;
  return node;
}

function compact(value, maxLength = 220) {
  const normalized = text(value).replace(/\s+/g, " ");
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function triggerLabel(triggerValue) {
  const trigger = record(triggerValue);
  if (trigger.type === "once") {
    const parsed = new Date(text(trigger.runAt));
    return Number.isFinite(parsed.getTime())
      ? tf("单次 {time}", {
          time: parsed.toLocaleString(getConsoleLocale() === "en" ? "en-US" : "zh-CN", { hour12: false }),
        })
      : t("单次执行");
  }
  if (trigger.type === "interval") {
    const seconds = Number(trigger.intervalSeconds);
    if (!Number.isFinite(seconds) || seconds <= 0) return t("固定间隔");
    const minutes = Math.round(seconds / 60);
    if (minutes % 1440 === 0) return tf("每 {count} 天", { count: minutes / 1440 });
    if (minutes % 60 === 0) return tf("每 {count} 小时", { count: minutes / 60 });
    return tf("每 {count} 分钟", { count: minutes });
  }
  return text(trigger.expression) || "Cron";
}

function operationLabel(operation) {
  return t({
    create: "新建任务",
    update: "修改任务",
    pause: "暂停任务",
    resume: "恢复任务",
    delete: "删除任务",
    run_once: "立即执行",
  }[operation] || "定时任务变更");
}

function modeLabel(mode) {
  if (mode === "development") return t("研发任务");
  if (mode === "heartbeat") return "Heartbeat";
  return t("日常助手");
}

function statusPresentation(status) {
  const presentation = {
    pending: ["待确认", "attention"],
    confirmed: ["已确认", "ok"],
    cancelled: ["已取消", "muted"],
    expired: ["已过期", "risk"],
    conflict: ["已失效", "risk"],
  }[status] || [status || "未知", "muted"];
  return [t(presentation[0]), presentation[1]];
}

function publicDraft(value) {
  const draft = record(value);
  const input = record(draft.input);
  const trigger = record(input.trigger);
  return {
    id: text(draft.id),
    operation: text(draft.operation),
    sourceSessionId: text(draft.sourceSessionId),
    scheduleId: text(draft.scheduleId) || undefined,
    expectedVersion: Number.isInteger(draft.expectedVersion)
      ? draft.expectedVersion
      : undefined,
    status: text(draft.status) || "pending",
    confirmationToken: text(draft.confirmationToken) || undefined,
    configurationRevision: Number.isInteger(draft.configurationRevision) ? draft.configurationRevision : 0,
    runId: text(draft.runId) || undefined,
    createdAt: text(draft.createdAt),
    expiresAt: text(draft.expiresAt),
    confirmedAt: text(draft.confirmedAt) || undefined,
    cancelledAt: text(draft.cancelledAt) || undefined,
    input: Object.keys(input).length > 0
      ? {
          ...input,
          name: text(input.name),
          description: text(input.description),
          executionMode: text(input.executionMode),
          prompt: text(input.prompt),
          workspacePath: text(input.workspacePath) || undefined,
          targetSessionId: text(input.targetSessionId) || undefined,
          skillName: text(input.skillName) || undefined,
          permissionMode: text(input.permissionMode) || undefined,
          notificationChannelIds: Array.isArray(input.notificationChannelIds)
            ? input.notificationChannelIds.map(text).filter(Boolean).slice(0, 5)
            : [],
          trigger: {
            ...trigger,
            type: text(trigger.type),
            timezone: text(trigger.timezone) || "Asia/Shanghai",
          },
        }
      : undefined,
  };
}

export function scheduleDraftViewFromEvent(message) {
  if (message?.type !== "schedule-draft") return null;
  const draft = publicDraft(message.payload?.draft);
  if (!draft.id || !draft.sourceSessionId) return null;
  return {
    id: `schedule-draft-${draft.id}`,
    kind: "schedule-draft",
    label: operationLabel(draft.operation),
    text: draft.input?.name || operationLabel(draft.operation),
    timestamp: message.timestamp || draft.createdAt,
    markdown: false,
    draft,
  };
}

export function applyScheduleDraftUpdate(view, message) {
  if (view?.kind !== "schedule-draft" || message?.type !== "schedule-draft-updated") {
    return view;
  }
  const payload = record(message.payload);
  if (text(payload.draftId) !== view.draft.id) return view;
  const status = text(payload.status) || view.draft.status;
  if (payload.draft && status === "pending") {
    const next = publicDraft(payload.draft);
    if (view.draft.status !== "pending" || next.id !== view.draft.id || next.sourceSessionId !== view.draft.sourceSessionId
      || next.configurationRevision < (view.draft.configurationRevision || 0)) return view;
    return { ...view, timestamp: message.timestamp || view.timestamp, draft: next };
  }
  return {
    ...view,
    timestamp: message.timestamp || view.timestamp,
    draft: {
      ...view.draft,
      status,
      scheduleId: text(payload.scheduleId) || view.draft.scheduleId,
      runId: text(payload.runId) || view.draft.runId,
      confirmationToken: status === "pending"
        ? view.draft.confirmationToken
        : undefined,
    },
  };
}

export function scheduleDraftViewSignature(view) {
  if (view?.kind !== "schedule-draft") return "";
  const draft = view.draft || {};
  return JSON.stringify({
    id: draft.id,
    status: draft.status,
    scheduleId: draft.scheduleId,
    runId: draft.runId,
    expiresAt: draft.expiresAt,
    confirmationToken: draft.confirmationToken,
    input: draft.input,
  });
}

export function scheduleDraftSearchTerms(draft) {
  const input = draft?.input || {};
  return [
    operationLabel(draft?.operation),
    input.name,
    input.description,
    modeLabel(input.executionMode),
    triggerLabel(input.trigger),
    input.trigger?.timezone,
    input.prompt,
    input.workspacePath,
    input.targetSessionId,
    input.skillName,
    draft?.scheduleId,
  ].filter(Boolean);
}

export function createScheduleDraftActionRunner({ requestJson }) {
  const locks = new Set();
  return {
    isRunning(draftId) {
      return locks.has(draftId);
    },
    async run(draft, action) {
      const draftId = text(draft?.id);
      if (!draftId || locks.has(draftId)) return null;
      locks.add(draftId);
      try {
        const result = await requestJson(
          `/schedule-drafts/${encodeURIComponent(draftId)}/${action}`,
          {
            method: "POST",
            body: JSON.stringify({
              sourceSessionId: draft.sourceSessionId,
              confirmationToken: draft.confirmationToken,
            }),
          },
        );
        return {
          ...draft,
          ...record(result?.draft),
          confirmationToken: undefined,
        };
      } finally {
        locks.delete(draftId);
      }
    },
  };
}

function appendField(documentRef, container, label, value) {
  if (!text(value)) return;
  const item = createElement(documentRef, "div", "session-schedule-draft-field");
  item.append(
    createElement(documentRef, "span", "", t(label)),
    createElement(documentRef, "strong", "", value),
  );
  container.append(item);
}

function actionErrorMessage(error) {
  const code = error instanceof Error ? error.message : "";
  if (code.includes("schedule_draft_expired")) return t("草稿已过期，请让助手重新生成");
  if (code.includes("schedule_version_conflict")) return t("任务已被修改，请重新生成操作草稿");
  if (code.includes("schedule_draft_not_pending")) return t("草稿状态已变化，请刷新后查看");
  if (code.includes("schedule_draft_token")) return t("确认信息已失效，请重新生成草稿");
  return scheduleConfigurationError(error) || t("操作失败，请稍后重试");
}

function actionErrorStatus(error) {
  const code = error instanceof Error ? error.message : "";
  if (code.includes("schedule_draft_expired")) return "expired";
  if (code.includes("schedule_version_conflict")) return "conflict";
  return "";
}

export function renderScheduleDraftCard({
  view,
  runner,
  notify = () => {},
  openSchedules = () => {},
  openSession = () => {},
  requestJson,
  documentRef = document,
}) {
  const draft = view.draft;
  const input = draft.input;
  const card = createElement(documentRef, "section", "session-schedule-draft-card");
  const header = createElement(documentRef, "header", "session-schedule-draft-header");
  const heading = createElement(documentRef, "div", "session-schedule-draft-heading");
  heading.append(
    createElement(documentRef, "span", "session-schedule-draft-kicker", operationLabel(draft.operation)),
    createElement(documentRef, "strong", "", input?.name || draft.scheduleId || t("定时任务")),
  );
  const status = statusPresentation(draft.status);
  header.append(
    heading,
    createElement(documentRef, "span", `status-pill ${status[1]}`, status[0]),
  );
  card.append(header);

  if (input?.description) {
    card.append(createElement(documentRef, "p", "session-schedule-draft-description", input.description));
  }
  const fields = createElement(documentRef, "div", "session-schedule-draft-fields");
  if (input) {
    appendField(documentRef, fields, "Provider", input.providerDisplayName || t("待选择"));
    appendField(documentRef, fields, "模型", input.model || t("待选择"));
    appendField(documentRef, fields, "模式", modeLabel(input.executionMode));
    appendField(documentRef, fields, "计划", triggerLabel(input.trigger));
    appendField(documentRef, fields, "时区", input.trigger?.timezone || "Asia/Shanghai");
    appendField(documentRef, fields, "工作区", input.workspacePath);
    appendField(documentRef, fields, "目标会话", input.targetSessionId);
    appendField(documentRef, fields, "Skill", input.skillName);
    appendField(
      documentRef,
      fields,
      "权限",
      input.permissionMode === "auto" ? "自动审查" : input.permissionMode,
    );
    appendField(
      documentRef,
      fields,
      "通知",
      scheduleNotificationLabel(input),
    );
  } else {
    appendField(documentRef, fields, "任务 ID", draft.scheduleId || "--");
  }
  card.append(fields);

  if (input?.prompt) {
    const prompt = createElement(documentRef, "div", "session-schedule-draft-prompt");
    prompt.append(
      createElement(documentRef, "span", "", t("任务内容")),
      createElement(documentRef, "p", "", compact(input.prompt)),
    );
    card.append(prompt);
  }

  const error = createElement(documentRef, "p", "session-schedule-draft-error");
  error.setAttribute("role", "alert");
  card.append(error);
  const actions = createElement(documentRef, "footer", "session-schedule-draft-actions");
  card.append(actions);

  const rerender = (nextDraft) => {
    card.replaceWith(renderScheduleDraftCard({
      view: { ...view, draft: nextDraft },
      runner,
      notify,
      openSchedules,
      openSession,
      requestJson,
      documentRef,
    }));
  };

  if (draft.status === "pending" && draft.confirmationToken) {
    const cancel = createElement(documentRef, "button", "ghost-button", t("取消"));
    const confirm = createElement(documentRef, "button", "primary-button", t("确认"));
    cancel.type = "button";
    confirm.type = "button";
    const configure = createElement(documentRef, "button", "ghost-button", t("修改配置"));
    configure.type = "button";
    configure.addEventListener("click", () => {
      if (configure.disabled || runner.isRunning(draft.id)) return;
      configure.disabled = true; cancel.disabled = true; confirm.disabled = true;
      const editor = createScheduleConfigurationEditor({ documentRef, input, requestJson,
        onClose: () => { configure.disabled = false; cancel.disabled = false; confirm.disabled = false; },
        onSave: async (settings) => {
          const result = await requestJson(`/schedule-drafts/${encodeURIComponent(draft.id)}/configure`, {
            method: "POST", body: JSON.stringify({ sourceSessionId: draft.sourceSessionId, confirmationToken: draft.confirmationToken, settings }),
          });
          rerender(publicDraft(result.draft));
        },
      });
      card.insertBefore(editor, actions);
    });
    const submit = async (action) => {
      if (runner.isRunning(draft.id)) return;
      error.textContent = "";
      cancel.disabled = true;
      confirm.disabled = true;
      try {
        const updated = await runner.run(draft, action);
        if (!updated) return;
        notify(action === "confirm" ? t("定时任务已确认") : t("草稿已取消"), "ok");
        rerender(updated);
      } catch (submitError) {
        const message = actionErrorMessage(submitError);
        error.textContent = message;
        cancel.disabled = false;
        confirm.disabled = false;
        const errorStatus = actionErrorStatus(submitError);
        if (errorStatus) {
          rerender({
            ...draft,
            status: errorStatus,
            confirmationToken: undefined,
          });
        }
      }
    };
    cancel.addEventListener("click", () => void submit("cancel"));
    confirm.addEventListener("click", () => void submit("confirm"));
    if (input && ["create", "update"].includes(draft.operation)) actions.append(configure);
    actions.append(cancel, confirm);
  } else {
    if (draft.scheduleId) {
      const openTask = createElement(documentRef, "button", "ghost-button", t("查看任务"));
      openTask.type = "button";
      openTask.addEventListener("click", () => openSchedules(draft.scheduleId));
      actions.append(openTask);
    }
    if (draft.runId) {
      const openRun = createElement(documentRef, "button", "primary-button", t("打开执行会话"));
      openRun.type = "button";
      openRun.addEventListener("click", async () => {
        openRun.disabled = true;
        try {
          const result = await requestJson(`/schedule-runs/${encodeURIComponent(draft.runId)}`);
          const sessionId = text(result?.run?.sessionId);
          if (!sessionId) throw new Error(t("执行会话正在创建，请稍后再试"));
          await openSession(sessionId);
        } catch (openError) {
          error.textContent = actionErrorMessage(openError);
        } finally {
          openRun.disabled = false;
        }
      });
      actions.append(openRun);
    }
  }
  return card;
}
import { getConsoleLocale, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
