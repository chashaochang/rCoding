import { plainTextSummary, dailyCronTime } from "./console-content-presentation.js?v=console-hierarchy-20261020";
import { createConsoleScheduleRunDetails, scheduleRunError } from "./console-schedule-run-details.js?v=schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { closeOpenThemedSelect } from "./console-select.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-reasoning-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import { createScheduleRuntimeControls, scheduleNotificationLabel, scheduleConfigurationError } from "./console-schedule-runtime.js?v=schedule-provider-20261020-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import { getConsoleLocale, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { formatDateTime } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";


const PAGE_SIZE = 20;

const ICONS = {
  edit: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"></path>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"></rect><rect x="14" y="4" width="4" height="16" rx="1"></rect>',
  play: '<path d="m7 4 13 8-13 8Z"></path>',
  run: '<path d="M12 2v6"></path><path d="m15 5-3 3-3-3"></path><circle cx="12" cy="15" r="7"></circle><path d="M12 12v3l2 1"></path>',
  delete: '<path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="m19 6-1 15H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path>',
  session: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4Z"></path>',
};

function stringValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function scheduleSessionOptions(sessions) {
  return (Array.isArray(sessions) ? sessions : [])
    .filter((session) => session?.canResume !== false)
    .map((session) => {
      const value = stringValue(session?.id);
      return {
        value,
        label: stringValue(session?.displayName)
          || stringValue(session?.title)
          || value,
      };
    })
    .filter((option) => option.value);
}

function numberValue(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function createElement(tagName, className = "", content = "") {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (content !== "") node.textContent = content;
  return node;
}

function icon(name) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = ICONS[name] || ICONS.edit;
  return node;
}

function actionButton(label, action, id, iconName, tone = "icon-button") {
  const button = createElement("button", `${tone} schedule-action-button`);
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  button.dataset.scheduleAction = action;
  button.dataset.scheduleId = id;
  button.append(icon(iconName));
  return button;
}

function appendQuery(params, key, value) {
  const normalized = stringValue(value);
  if (normalized) params.set(key, normalized);
}

export function buildScheduleQuery({
  offset = 0,
  limit = PAGE_SIZE,
  search = "",
  status = "",
  executionMode = "",
} = {}) {
  const params = new URLSearchParams();
  params.set("offset", String(Math.max(0, Math.floor(numberValue(offset, 0)))));
  params.set("limit", String(Math.max(1, Math.min(100, Math.floor(numberValue(limit, PAGE_SIZE))))));
  appendQuery(params, "search", search);
  appendQuery(params, "status", status);
  appendQuery(params, "executionMode", executionMode);
  return `/schedules?${params.toString()}`;
}

function buildRunQuery({ offset = 0, limit = PAGE_SIZE, status = "", scheduleId = "" } = {}) {
  const params = new URLSearchParams();
  params.set("offset", String(Math.max(0, Math.floor(numberValue(offset, 0)))));
  params.set("limit", String(Math.max(1, Math.min(100, Math.floor(numberValue(limit, PAGE_SIZE))))));
  appendQuery(params, "status", status);
  appendQuery(params, "scheduleId", scheduleId);
  return `/schedule-runs?${params.toString()}`;
}

function localDateTimeParts(value) {
  const match = stringValue(value).match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/,
  );
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  };
}

function partsInTimezone(date, timezone) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function zonedLocalToIso(value, timezone) {
  const desired = localDateTimeParts(value);
  if (!desired) throw new Error(t("请输入有效时间"));
  const desiredUtc = Date.UTC(
    desired.year,
    desired.month - 1,
    desired.day,
    desired.hour,
    desired.minute,
    desired.second,
  );
  let timestamp = desiredUtc;
  for (let index = 0; index < 3; index += 1) {
    const actual = partsInTimezone(new Date(timestamp), timezone);
    const actualUtc = Date.UTC(
      Number(actual.year),
      Number(actual.month) - 1,
      Number(actual.day),
      Number(actual.hour),
      Number(actual.minute),
      Number(actual.second),
    );
    timestamp += desiredUtc - actualUtc;
  }
  return new Date(timestamp).toISOString();
}

function isoToLocalInput(value, timezone) {
  if (!stringValue(value)) return "";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  const parts = partsInTimezone(parsed, timezone);
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

function optional(value) {
  const normalized = stringValue(value);
  return normalized || undefined;
}

export function buildScheduleInput(form, now = new Date()) {
  const timezone = stringValue(form.timezone) || "Asia/Shanghai";
  const triggerType = stringValue(form.triggerType) || "cron";
  let trigger;
  if (triggerType === "once") {
    trigger = {
      type: "once",
      runAt: zonedLocalToIso(form.runAt, timezone),
      timezone,
    };
  } else if (triggerType === "interval") {
    trigger = {
      type: "interval",
      intervalSeconds: Math.round(numberValue(form.intervalMinutes, 0) * 60),
      startsAt: stringValue(form.intervalStartsAt)
        ? zonedLocalToIso(form.intervalStartsAt, timezone)
        : now.toISOString(),
      timezone,
    };
  } else {
    trigger = {
      type: "cron",
      expression: stringValue(form.cronExpression),
      timezone,
    };
  }

  const executionMode = stringValue(form.executionMode) || "assistant";
  const input = {
    name: stringValue(form.name),
    description: stringValue(form.description),
    executionMode,
    trigger,
    prompt: stringValue(form.prompt),
    notificationChannelIds: Array.isArray(form.notificationChannelIds)
      ? form.notificationChannelIds.map(stringValue).filter(Boolean).slice(0, 5)
      : [],
    notifyOnFailure: form.notifyOnFailure !== false,
    notificationMode: form.notificationMode || (form.notificationChannelIds?.length ? "channels" : "none"),
    notificationSummaryMaxChars: 800,
    maxRuntimeSeconds: Math.round(numberValue(form.maxRuntimeSeconds, 900)),
    maxHeartbeatWaitSeconds: Math.round(numberValue(form.maxHeartbeatWaitSeconds, 600)),
    maxConsecutiveFailures: 3,
  };

  if (executionMode === "development") {
    input.workspacePath = stringValue(form.workspacePath);
    input.skillName = optional(form.skillName);
    input.permissionMode = "auto";
  }
  if (executionMode === "heartbeat") {
    input.targetSessionId = stringValue(form.targetSessionId);
  } else {
    input.providerConfigId = optional(form.providerConfigId);
    input.model = optional(form.model);
    input.reasoningEffort = optional(form.reasoningEffort);
    input.serviceTier = optional(form.serviceTier);
  }
  return input;
}

export function scheduleTriggerLabel(trigger = {}) {
  if (trigger.type === "once") {
    return tf("单次 {time}", { time: formatDateTime(trigger.runAt) });
  }
  if (trigger.type === "interval") {
    const minutes = Math.round(numberValue(trigger.intervalSeconds, 0) / 60);
    return minutes % 1440 === 0
      ? tf("每 {count} 天", { count: minutes / 1440 })
      : minutes % 60 === 0
        ? tf("每 {count} 小时", { count: minutes / 60 })
        : tf("每 {count} 分钟", { count: minutes });
  }
  const daily = dailyCronTime(trigger.expression);
  return daily ? tf("每天 {time}", { time: daily }) : t("自定义计划");
}

function modeLabel(value) {
  if (value === "development") return t("研发任务");
  if (value === "heartbeat") return "Heartbeat";
  return t("日常助手");
}

function scheduleStatus(value) {
  const labels = {
    active: [t("活动"), "ok"],
    paused: [t("已暂停"), "attention"],
    expired: [t("已过期"), "muted"],
    disabled: [t("已停用"), "risk"],
  };
  return labels[value] || [value || t("未知"), "muted"];
}

function runStatus(value) {
  const labels = {
    queued: [t("排队中"), "attention"],
    waiting_session: [t("等待会话"), "attention"],
    running: [t("执行中"), "running"],
    succeeded: [t("成功"), "ok"],
    failed: [t("失败"), "risk"],
    cancelled: [t("已取消"), "muted"],
    skipped_busy: [t("已跳过"), "muted"],
    needs_attention: [t("需要处理"), "risk"],
  };
  return labels[value] || [value || t("未知"), "muted"];
}

function statusPill(presentation) {
  return createElement("span", `status-pill ${presentation[1]}`, presentation[0]);
}

function pageText(page) {
  const total = numberValue(page.total, 0);
  if (!total) return t("0 项");
  const start = numberValue(page.offset, 0) + 1;
  const end = Math.min(total, start + numberValue(page.limit, PAGE_SIZE) - 1);
  return `${start}-${end} / ${total}`;
}

function emptyRow(message) {
  return createElement("div", "schedule-empty-row", message);
}

function channelDeliveryLabel(results) {
  if (!Array.isArray(results) || !results.length) return t("未通知");
  const delivered = results.filter((item) => item.status === "delivered").length;
  const failed = results.filter((item) => item.status === "failed" || item.status === "abandoned").length;
  if (failed) return tf("{delivered} 成功 · {failed} 失败", { delivered, failed });
  return tf("{delivered}/{total} 已送达", { delivered, total: results.length });
}

export function createConsoleSchedulesController({
  requestJson,
  notify = () => {},
  getSummary = () => ({}),
  getSessions = () => [],
  openSession = () => {},
  renderMarkdown,
  copyText = () => {},
  documentRef = document,
  windowRef = window,
  confirmAction = async () => false,
}) {
  const runDetails = createConsoleScheduleRunDetails({ requestJson, openSession, renderMarkdown, copyText, documentRef, windowRef });
  const byId = (id) => documentRef.getElementById(id);
  const elements = {
    page: byId("view-automation"),
    tabs: Array.from(documentRef.querySelectorAll("[data-schedule-tab]")),
    panels: Array.from(documentRef.querySelectorAll("[data-schedule-panel]")),
    activeCount: byId("scheduleActiveCount"),
    runCount: byId("scheduleRunCount"),
    search: byId("scheduleSearchInput"),
    statusFilter: byId("scheduleStatusFilter"),
    modeFilter: byId("scheduleModeFilter"),
    createButton: byId("scheduleCreateButton"),
    taskList: byId("scheduleTaskList"),
    taskPageInfo: byId("scheduleTaskPageInfo"),
    taskPrev: byId("scheduleTaskPrev"),
    taskNext: byId("scheduleTaskNext"),
    runStatusFilter: byId("scheduleRunStatusFilter"),
    runTaskFilter: byId("scheduleRunTaskFilter"),
    runRefresh: byId("scheduleRunRefreshButton"),
    runList: byId("scheduleRunList"),
    runPageInfo: byId("scheduleRunPageInfo"),
    runPrev: byId("scheduleRunPrev"),
    runNext: byId("scheduleRunNext"),
    editorDialog: byId("scheduleEditorDialog"),
    editorForm: byId("scheduleEditorForm"),
    editorTitle: byId("scheduleEditorTitle"),
    editorClose: byId("scheduleEditorClose"),
    editorCancel: byId("scheduleEditorCancel"),
    editorSubmit: byId("scheduleEditorSubmit"),
    editorError: byId("scheduleEditorError"),
    editorId: byId("scheduleEditorId"),
    editorVersion: byId("scheduleEditorVersion"),
    editorName: byId("scheduleEditorName"),
    editorDescription: byId("scheduleEditorDescription"),
    editorMode: byId("scheduleEditorMode"),
    editorTriggerType: byId("scheduleEditorTriggerType"),
    editorCron: byId("scheduleEditorCron"),
    editorInterval: byId("scheduleEditorInterval"),
    editorIntervalStart: byId("scheduleEditorIntervalStart"),
    editorRunAt: byId("scheduleEditorRunAt"),
    editorTimezone: byId("scheduleEditorTimezone"),
    editorWorkspace: byId("scheduleEditorWorkspace"),
    editorSkill: byId("scheduleEditorSkill"),
    editorTargetSession: byId("scheduleEditorTargetSession"),
    editorProvider: byId("scheduleEditorProvider"),
    editorNotificationMode: byId("scheduleEditorNotificationMode"),
    editorModel: byId("scheduleEditorModel"),
    editorReasoning: byId("scheduleEditorReasoning"),
    editorSpeed: byId("scheduleEditorSpeed"),
    editorRuntime: byId("scheduleEditorRuntime"),
    editorHeartbeatWait: byId("scheduleEditorHeartbeatWait"),
    editorPrompt: byId("scheduleEditorPrompt"),
    editorChannels: byId("scheduleEditorChannels"),
    editorNotifyFailure: byId("scheduleEditorNotifyFailure"),
    editorPaused: byId("scheduleEditorPaused"),
    workspaceOptions: byId("scheduleWorkspaceOptions"),
    sessionOptions: byId("scheduleSessionOptions"),
  };
  const state = {
    tab: "tasks",
    taskPage: { items: [], total: 0, offset: 0, limit: PAGE_SIZE },
    runPage: { items: [], total: 0, offset: 0, limit: PAGE_SIZE },
    channels: [],
    loading: new Set(),
    actionLocks: new Set(),
    searchTimer: 0,
    taskRequestId: 0,
    runRequestId: 0,
    channelRequestId: 0,
  };

  const runtimeControls = createScheduleRuntimeControls({ documentRef, provider: elements.editorProvider,
    model: elements.editorModel, mode: elements.editorNotificationMode, channels: elements.editorChannels,
    reasoning: elements.editorReasoning, speed: elements.editorSpeed });

  function setBusy(key, busy) {
    if (busy) state.loading.add(key);
    else state.loading.delete(key);
  }

  async function withActionLock(key, button, action) {
    if (state.actionLocks.has(key)) return undefined;
    state.actionLocks.add(key);
    if (button) button.disabled = true;
    try {
      return await action();
    } finally {
      state.actionLocks.delete(key);
      if (button?.isConnected) button.disabled = false;
    }
  }

  function renderTasks() {
    elements.taskList.replaceChildren();
    if (state.loading.has("tasks") && !state.taskPage.items.length) {
      elements.taskList.append(emptyRow(t("正在加载任务…")));
    } else if (!state.taskPage.items.length) {
      elements.taskList.append(emptyRow(t("没有符合条件的任务")));
    } else {
      for (const schedule of state.taskPage.items) {
        const row = createElement("article", "schedule-table schedule-task-table schedule-task-row");
        row.dataset.scheduleRowId = schedule.id;
        const main = createElement("div", "schedule-row-main");
        main.append(
          createElement("strong", "", schedule.name || t("未命名任务")),
          createElement("span", "schedule-task-preview", plainTextSummary(schedule.prompt || schedule.description || "")),
          createElement("span", "", `${schedule.providerDisplayName || t("待选择 Provider")} · ${schedule.model || t("待选择模型")} · ${scheduleNotificationLabel(schedule)}`),
        );
        const plan = createElement("div", "schedule-plan-cell");
        plan.append(
          createElement("strong", "", scheduleTriggerLabel(schedule.trigger)),
          createElement("span", "", schedule.trigger?.timezone || "Asia/Shanghai"),
        );
        if (schedule.trigger?.expression) {
          const raw = createElement("details", "schedule-raw-plan");
          raw.append(createElement("summary", "", t("计划详情")), createElement("span", "", schedule.trigger.expression));
          plan.append(raw);
        }
        const status = scheduleStatus(schedule.status);
        const actions = createElement("div", "schedule-row-actions");
        const edit = actionButton(t("编辑"), "edit", schedule.id, "edit");
        edit.classList.add("schedule-edit-button"); edit.append(createElement("span", "", t("编辑"))); actions.append(edit);
        if (schedule.status === "active" || schedule.status === "paused") {
          actions.append(actionButton(
            t(schedule.status === "active" ? "暂停" : "恢复"),
            schedule.status === "active" ? "pause" : "resume",
            schedule.id,
            schedule.status === "active" ? "pause" : "play",
          ));
        }
        actions.append(
          actionButton(t("立即执行"), "run", schedule.id, "run"),
          actionButton(t("删除"), "delete", schedule.id, "delete", "icon-button danger-button"),
        );
        row.append(
          main,
          createElement("span", "schedule-mode-cell", modeLabel(schedule.executionMode)),
          plan,
          createElement("span", "schedule-time-cell schedule-next-run", schedule.nextRunAt ? formatDateTime(schedule.nextRunAt) : t(schedule.status === "paused" ? "恢复后执行" : "暂无下次执行")),
          statusPill(status),
          actions,
        );
        elements.taskList.append(row);
      }
    }
    elements.taskPageInfo.textContent = pageText(state.taskPage);
    elements.taskPrev.disabled = state.taskPage.offset <= 0 || state.loading.has("tasks");
    elements.taskNext.disabled = state.taskPage.offset + state.taskPage.limit >= state.taskPage.total || state.loading.has("tasks");
  }

  function renderRuns() {
    elements.runList.replaceChildren();
    if (state.loading.has("runs") && !state.runPage.items.length) {
      elements.runList.append(emptyRow(t("正在加载执行记录…")));
    } else if (!state.runPage.items.length) {
      elements.runList.append(emptyRow(t("没有符合条件的执行记录")));
    } else {
      const taskNames = new Map(state.taskPage.items.map((item) => [item.id, item.name]));
      for (const run of state.runPage.items) {
        const row = createElement("article", "schedule-table schedule-run-table schedule-run-row");
        const main = createElement("div", "schedule-row-main");
        main.append(
          createElement("strong", "", taskNames.get(run.scheduleId) || run.scheduleId),
          createElement("span", "schedule-run-preview", run.errorCode ? scheduleRunError(run.errorCode)
            : plainTextSummary(run.resultSummary || run.promptSummary || t("等待结果"))),
          createElement("span", "", `${run.providerDisplayName || t("未记录 Provider")} · ${run.model || t("未记录模型")}`),
        );
        const result = createElement("div", "schedule-run-result");
        result.append(statusPill(runStatus(run.status)));
        if (run.finishedAt) result.append(createElement("span", "", formatDateTime(run.finishedAt)));
        const tokens = numberValue(run.totalTokens, 0);
        const resultAction = ["queued", "waiting_session", "running"].includes(run.status) ? "查看进度" : "查看结果";
        const sessionButton = actionButton(t(resultAction), "run-details", run.id, "session");
        sessionButton.classList.add("schedule-run-details-button");
        sessionButton.append(createElement("span", "", t(resultAction)));
        row.append(
          main,
          createElement("span", "schedule-time-cell", formatDateTime(run.plannedAt)),
          result,
          createElement("span", "schedule-token-cell", tokens ? tokens.toLocaleString(getConsoleLocale() === "en" ? "en-US" : "zh-CN") : "--"),
          createElement("span", "schedule-delivery-cell", channelDeliveryLabel(run.notificationResults)),
          sessionButton,
        );
        elements.runList.append(row);
      }
    }
    elements.runPageInfo.textContent = pageText(state.runPage);
    elements.runPrev.disabled = state.runPage.offset <= 0 || state.loading.has("runs");
    elements.runNext.disabled = state.runPage.offset + state.runPage.limit >= state.runPage.total || state.loading.has("runs");
  }

  function fillResourceOptions() {
    const summary = getSummary() || {};
    elements.workspaceOptions.replaceChildren();
    for (const workspace of summary.workspaces || []) {
      const option = createElement("option");
      option.value = stringValue(workspace.id);
      option.label = stringValue(workspace.label) || option.value;
      if (option.value) elements.workspaceOptions.append(option);
    }
    elements.sessionOptions.replaceChildren();
    for (const session of scheduleSessionOptions(getSessions())) {
      const option = createElement("option");
      option.value = session.value;
      option.label = session.label;
      elements.sessionOptions.append(option);
    }
  }

  function updateEditorVisibility() {
    runtimeControls.setExecutionMode(elements.editorMode.value);
    const mode = elements.editorMode.value;
    if (mode === "heartbeat") runtimeControls.setTargetSession(getSessions().find((session) => session.id === elements.editorTargetSession.value));
    const trigger = elements.editorTriggerType.value;
    for (const field of documentRef.querySelectorAll("[data-schedule-mode-field]")) {
      field.classList.toggle("hidden", field.dataset.scheduleModeField !== mode);
    }
    for (const field of documentRef.querySelectorAll("[data-schedule-trigger-field]")) {
      field.classList.toggle("hidden", field.dataset.scheduleTriggerField !== trigger);
    }
    for (const field of documentRef.querySelectorAll(".schedule-runtime-field")) {
      field.classList.toggle("hidden", mode === "heartbeat");
    }
  }

  function resetEditor() {
    elements.editorForm.reset();
    elements.editorId.value = "";
    elements.editorVersion.value = "";
    elements.editorMode.value = "assistant";
    elements.editorTriggerType.value = "cron";
    elements.editorCron.value = "0 9 * * *";
    elements.editorInterval.value = "1440";
    elements.editorTimezone.value = Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";
    elements.editorRuntime.value = "900";
    elements.editorHeartbeatWait.value = "600";
    elements.editorNotifyFailure.checked = true;
    elements.editorPaused.checked = false;
    elements.editorPaused.disabled = false;
    elements.editorError.textContent = "";
    runtimeControls.load({ providers: [], channels: [] });
    updateEditorVisibility();
  }

  function openEditor(schedule) {
    fillResourceOptions();
    resetEditor();
    if (schedule) {
      const timezone = schedule.trigger?.timezone || "Asia/Shanghai";
      elements.editorTitle.textContent = t("编辑任务");
      elements.editorId.value = schedule.id;
      elements.editorVersion.value = String(schedule.version || 1);
      elements.editorName.value = schedule.name || "";
      elements.editorDescription.value = schedule.description || "";
      elements.editorMode.value = schedule.executionMode || "assistant";
      elements.editorTriggerType.value = schedule.trigger?.type || "cron";
      elements.editorCron.value = schedule.trigger?.expression || "0 9 * * *";
      elements.editorInterval.value = String(Math.max(5, Math.round(numberValue(schedule.trigger?.intervalSeconds, 86400) / 60)));
      elements.editorIntervalStart.value = isoToLocalInput(schedule.trigger?.startsAt, timezone);
      elements.editorRunAt.value = isoToLocalInput(schedule.trigger?.runAt, timezone);
      elements.editorTimezone.value = timezone;
      elements.editorWorkspace.value = schedule.workspacePath || "";
      elements.editorSkill.value = schedule.skillName || "";
      elements.editorTargetSession.value = schedule.targetSessionId || "";
      elements.editorModel.value = schedule.model || "";
      elements.editorReasoning.value = schedule.reasoningEffort || "";
      elements.editorSpeed.value = schedule.serviceTier || "";
      elements.editorRuntime.value = String(schedule.maxRuntimeSeconds || 900);
      elements.editorHeartbeatWait.value = String(schedule.maxHeartbeatWaitSeconds || 600);
      elements.editorPrompt.value = schedule.prompt || "";
      elements.editorNotifyFailure.checked = schedule.notifyOnFailure !== false;
      elements.editorPaused.checked = schedule.status === "paused";
      elements.editorPaused.disabled = true;
    } else {
      elements.editorTitle.textContent = t("新建任务");
    }
    updateEditorVisibility();
    elements.editorDialog.classList.remove("hidden");
    elements.editorDialog.setAttribute("aria-hidden", "false");
    documentRef.body.classList.add("schedule-editor-open");
    windowRef.requestAnimationFrame(() => elements.editorName.focus());
    void loadEditorChannels(schedule || {});
  }

  function closeEditor(force = false) {
    if (!force && state.actionLocks.has("editor")) return;
    closeOpenThemedSelect();
    state.channelRequestId += 1;
    elements.editorDialog.classList.add("hidden");
    elements.editorDialog.setAttribute("aria-hidden", "true");
    documentRef.body.classList.remove("schedule-editor-open");
  }

  function editorValues() {
    const runtime = runtimeControls.read();
    return {
      name: elements.editorName.value,
      description: elements.editorDescription.value,
      executionMode: elements.editorMode.value,
      triggerType: elements.editorTriggerType.value,
      cronExpression: elements.editorCron.value,
      intervalMinutes: elements.editorInterval.value,
      intervalStartsAt: elements.editorIntervalStart.value,
      runAt: elements.editorRunAt.value,
      timezone: elements.editorTimezone.value,
      workspacePath: elements.editorWorkspace.value,
      skillName: elements.editorSkill.value,
      targetSessionId: elements.editorTargetSession.value,
      model: elements.editorModel.value,
      reasoningEffort: elements.editorReasoning.value,
      serviceTier: elements.editorSpeed.value,
      prompt: elements.editorPrompt.value,
      notificationChannelIds: Array.from(
        elements.editorChannels.querySelectorAll("input:checked"),
        (input) => input.value,
      ),
      notifyOnFailure: elements.editorNotifyFailure.checked,
      maxRuntimeSeconds: elements.editorRuntime.value,
      maxHeartbeatWaitSeconds: elements.editorHeartbeatWait.value,
      ...runtime,
    };
  }

  async function submitEditor(event) {
    event.preventDefault();
    elements.editorError.textContent = "";
    await withActionLock("editor", elements.editorSubmit, async () => {
      try {
        const input = buildScheduleInput(editorValues());
        const scheduleId = elements.editorId.value;
        if (scheduleId) {
          await requestJson(`/schedules/${encodeURIComponent(scheduleId)}`, {
            method: "PUT",
            body: JSON.stringify({
              expectedVersion: Number(elements.editorVersion.value),
              input,
            }),
          });
        } else {
          await requestJson("/schedules", {
            method: "POST",
            body: JSON.stringify({
              input,
              status: elements.editorPaused.checked ? "paused" : "active",
            }),
          });
        }
        closeEditor(true);
        notify(t(scheduleId ? "任务已更新" : "任务已创建"), "ok");
        state.taskPage.offset = 0;
        await Promise.all([loadTasks(), refreshSummary()]);
      } catch (error) {
        elements.editorError.textContent = scheduleConfigurationError(error) || t("保存失败");
      }
    });
  }

  async function loadTasks() {
    const requestId = ++state.taskRequestId;
    setBusy("tasks", true);
    renderTasks();
    try {
      const page = await requestJson(buildScheduleQuery({
        offset: state.taskPage.offset,
        limit: PAGE_SIZE,
        search: elements.search.value,
        status: elements.statusFilter.value,
        executionMode: elements.modeFilter.value,
      }));
      if (requestId === state.taskRequestId) state.taskPage = page;
    } catch (error) {
      if (requestId === state.taskRequestId) {
        notify(error instanceof Error ? error.message : t("任务加载失败"), "risk");
      }
    } finally {
      if (requestId === state.taskRequestId) {
        setBusy("tasks", false);
        renderTasks();
      }
    }
  }

  async function loadRuns() {
    const requestId = ++state.runRequestId;
    setBusy("runs", true);
    renderRuns();
    try {
      const page = await requestJson(buildRunQuery({
        offset: state.runPage.offset,
        limit: PAGE_SIZE,
        status: elements.runStatusFilter.value,
        scheduleId: elements.runTaskFilter.value,
      }));
      if (requestId === state.runRequestId) state.runPage = page;
    } catch (error) {
      if (requestId === state.runRequestId) {
        notify(error instanceof Error ? error.message : t("执行记录加载失败"), "risk");
      }
    } finally {
      if (requestId === state.runRequestId) {
        setBusy("runs", false);
        renderRuns();
      }
    }
  }

  async function loadEditorChannels(input = {}) {
    const requestId = ++state.channelRequestId;
    elements.editorSubmit.disabled = true;
    runtimeControls.setLoading(true);
    elements.editorChannels.textContent = t("正在加载配置…");
    try {
      const response = await requestJson("/schedule-options");
      if (requestId !== state.channelRequestId) return;
      state.channels = response.channels || [];
      runtimeControls.load(response, input);
      updateEditorVisibility();
      elements.editorSubmit.disabled = false;
    } catch (error) {
      if (requestId !== state.channelRequestId) return;
      elements.editorError.textContent = scheduleConfigurationError(error);
      elements.editorChannels.textContent = t("配置加载失败，请关闭后重试");
    }
  }

  async function refreshSummary() {
    const results = await Promise.allSettled([
      requestJson(buildScheduleQuery({ status: "active", limit: 1 })),
      requestJson(buildRunQuery({ limit: 1 })),
    ]);
    if (results[0].status === "fulfilled") elements.activeCount.textContent = String(results[0].value.total || 0);
    if (results[1].status === "fulfilled") elements.runCount.textContent = String(results[1].value.total || 0);
  }

  async function loadCurrent() {
    await refreshSummary();
    if (state.tab === "runs") return loadRuns();
    return loadTasks();
  }

  function activate(tab, { skipLoad = false } = {}) {
    state.tab = ["tasks", "runs"].includes(tab) ? tab : "tasks";
    if (elements.page?.dataset?.toolTabsManaged !== "true") {
      for (const button of elements.tabs) {
        const active = button.dataset.scheduleTab === state.tab;
        button.classList.toggle("active", active);
        button.setAttribute("aria-selected", active ? "true" : "false");
        button.tabIndex = active ? 0 : -1;
      }
      for (const panel of elements.panels) {
        const active = panel.dataset.schedulePanel === state.tab;
        panel.classList.toggle("hidden", !active);
        panel.hidden = !active;
      }
    }
    if (!skipLoad) void loadCurrent();
  }

  async function runScheduleAction(button, schedule) {
    const action = button.dataset.scheduleAction;
    const key = `${action}:${schedule.id}`;
    await withActionLock(key, button, async () => {
      if (action === "edit") {
        openEditor(schedule);
        return;
      }
      if (action === "delete") {
        const confirmed = await confirmAction({
          title: t("删除定时任务"),
          message: tf("删除任务“{name}”？", { name: schedule.name }),
          confirmLabel: t("确认删除"),
          cancelLabel: t("取消"),
          tone: "danger",
        });
        if (!confirmed) return;
        await requestJson(`/schedules/${encodeURIComponent(schedule.id)}`, {
          method: "DELETE",
          body: JSON.stringify({ expectedVersion: schedule.version }),
        });
        notify(t("任务已删除"), "ok");
      } else {
        const pathAction = action === "run" ? "run-once" : action;
        await requestJson(`/schedules/${encodeURIComponent(schedule.id)}/${pathAction}`, {
          method: "POST",
          body: JSON.stringify({ expectedVersion: schedule.version }),
        });
        notify(t(action === "run" ? "任务已加入执行队列" : action === "pause" ? "任务已暂停" : "任务已恢复"), "ok");
      }
      await Promise.all([loadTasks(), refreshSummary()]);
      if (action === "run" && state.tab === "runs") await loadRuns();
    }).catch((error) => notify(error instanceof Error ? error.message : t("操作失败"), "risk"));
  }

  function bindEvents() {
    if (elements.page?.dataset?.toolTabsManaged !== "true") {
      for (const button of elements.tabs) {
        button.addEventListener("click", () => activate(button.dataset.scheduleTab));
      }
    }
    elements.createButton.addEventListener("click", () => openEditor());
    elements.editorClose.addEventListener("click", closeEditor);
    elements.editorCancel.addEventListener("click", closeEditor);
    elements.editorMode.addEventListener("change", updateEditorVisibility);
    elements.editorTargetSession.addEventListener("input", updateEditorVisibility);
    elements.editorTriggerType.addEventListener("change", updateEditorVisibility);
    elements.editorForm.addEventListener("submit", submitEditor);
    elements.editorDialog.addEventListener("click", (event) => {
      if (event.target === elements.editorDialog) closeEditor();
    });
    elements.search.addEventListener("input", () => {
      windowRef.clearTimeout(state.searchTimer);
      state.searchTimer = windowRef.setTimeout(() => {
        state.taskPage.offset = 0;
        void loadTasks();
      }, 180);
    });
    for (const filter of [elements.statusFilter, elements.modeFilter]) {
      filter.addEventListener("change", () => {
        state.taskPage.offset = 0;
        void loadTasks();
      });
    }
    elements.taskPrev.addEventListener("click", () => {
      state.taskPage.offset = Math.max(0, state.taskPage.offset - PAGE_SIZE);
      void loadTasks();
    });
    elements.taskNext.addEventListener("click", () => {
      state.taskPage.offset += PAGE_SIZE;
      void loadTasks();
    });
    elements.runStatusFilter.addEventListener("change", () => {
      state.runPage.offset = 0;
      void loadRuns();
    });
    elements.runTaskFilter.addEventListener("change", () => {
      state.runPage.offset = 0;
      void loadRuns();
    });
    elements.runRefresh.addEventListener("click", () => void loadRuns());
    elements.runPrev.addEventListener("click", () => {
      state.runPage.offset = Math.max(0, state.runPage.offset - PAGE_SIZE);
      void loadRuns();
    });
    elements.runNext.addEventListener("click", () => {
      state.runPage.offset += PAGE_SIZE;
      void loadRuns();
    });
    elements.taskList.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("[data-schedule-action]") : null;
      if (!button) return;
      const schedule = state.taskPage.items.find((item) => item.id === button.dataset.scheduleId);
      if (schedule) void runScheduleAction(button, schedule);
    });
    elements.runList.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest('[data-schedule-action="run-details"]') : null;
      if (button?.dataset.scheduleId) runDetails.open(button.dataset.scheduleId, button);
    });
    documentRef.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !elements.editorDialog.classList.contains("hidden")) closeEditor();
    });
  }

  bindEvents();

  return {
    load: loadCurrent,
    activate,
    // 语言切换只重绘已缓存分页和编辑器，不触发任何网络请求。
    render() {
      renderTasks();
      renderRuns();
      runtimeControls.render();
      if (!elements.editorDialog.classList.contains("hidden")) {
        elements.editorTitle.textContent = t(elements.editorId.value ? "编辑任务" : "新建任务");
      }
    },
    deactivate() { runDetails.close(); },
    reset() {
      runDetails.close();
      closeEditor(true);
      state.taskRequestId += 1;
      state.runRequestId += 1;
      state.channelRequestId += 1;
      state.taskPage = { items: [], total: 0, offset: 0, limit: PAGE_SIZE };
      state.runPage = { items: [], total: 0, offset: 0, limit: PAGE_SIZE };
      state.channels = [];
    },
  };
}
