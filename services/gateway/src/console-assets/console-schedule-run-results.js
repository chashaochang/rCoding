function text(value, maxLength = 20_000) {
  if (typeof value !== "string") return "";
  const normalized = value.trim();
  const characters = Array.from(normalized);
  return characters.length <= maxLength
    ? normalized
    : `${characters.slice(0, maxLength - 1).join("")}…`;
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

function statusPresentation(status) {
  const presentation = {
    succeeded: ["已完成", "ok"],
    failed: ["失败", "risk"],
    cancelled: ["已取消", "muted"],
    skipped_busy: ["已跳过", "muted"],
    needs_attention: ["需处理", "attention"],
  }[status] || [status || "已结束", "muted"];
  return [t(presentation[0]), presentation[1]];
}

function publicResult(value) {
  const result = record(value);
  return {
    scheduleId: text(result.scheduleId, 160),
    scheduleRunId: text(result.scheduleRunId, 160),
    scheduleName: text(result.scheduleName, 160) || t("定时任务"),
    status: text(result.status, 40),
    resultSummary: text(result.resultSummary, 2_000),
    content: text(result.content, 20_000),
    executionSessionId: text(result.executionSessionId, 160) || undefined,
    errorCode: text(result.errorCode, 240) || undefined,
  };
}

export function scheduleRunResultViewFromEvent(message) {
  if (message?.type !== "schedule-run-result") return null;
  const result = publicResult(message.payload);
  if (!result.scheduleId || !result.scheduleRunId || !result.status) return null;
  return {
    id: `schedule-run-result-${result.scheduleRunId}`,
    kind: "schedule-run-result",
    label: t("定时任务结果"),
    text: result.resultSummary || result.content,
    timestamp: message.timestamp || "",
    markdown: false,
    result,
  };
}

export function scheduleRunResultViewSignature(view) {
  if (view?.kind !== "schedule-run-result") return "";
  return JSON.stringify(view.result || {});
}

export function scheduleRunResultSearchTerms(result) {
  return [
    result?.scheduleName,
    result?.status,
    result?.resultSummary,
    result?.content,
    result?.errorCode,
  ].filter(Boolean);
}

export function renderScheduleRunResultCard({
  view,
  renderMarkdown,
  openSession = () => {},
  documentRef = document,
}) {
  const result = view.result || {};
  const card = createElement(documentRef, "section", "session-schedule-run-result-card");
  const header = createElement(documentRef, "header", "session-schedule-run-result-header");
  const heading = createElement(documentRef, "div", "session-schedule-run-result-heading");
  heading.append(
    createElement(documentRef, "span", "session-schedule-run-result-kicker", t("定时任务结果")),
    createElement(documentRef, "strong", "", result.scheduleName || t("定时任务")),
  );
  const status = statusPresentation(result.status);
  header.append(
    heading,
    createElement(documentRef, "span", `status-pill ${status[1]}`, status[0]),
  );
  card.append(header);

  const summary = createElement(
    documentRef,
    "p",
    "session-schedule-run-result-summary",
    result.resultSummary || t("任务已结束。"),
  );
  card.append(summary);

  const content = text(result.content);
  const hasSeparateContent = content && content !== text(result.resultSummary);
  const body = createElement(documentRef, "div", "session-schedule-run-result-body");
  body.hidden = true;
  card.append(body);

  const actions = createElement(documentRef, "footer", "session-schedule-run-result-actions");
  if (hasSeparateContent) {
    const toggle = createElement(documentRef, "button", "ghost-button", t("展开完整结果"));
    toggle.type = "button";
    toggle.setAttribute("aria-expanded", "false");
    let expanded = false;
    toggle.addEventListener("click", () => {
      expanded = !expanded;
      toggle.textContent = expanded ? t("收起完整结果") : t("展开完整结果");
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      body.hidden = !expanded;
      if (expanded && body.childNodes.length === 0) {
        body.append(renderMarkdown(content));
      }
    });
    actions.append(toggle);
  }
  if (result.executionSessionId) {
    const open = createElement(documentRef, "button", "primary-button", t("查看执行会话"));
    open.type = "button";
    open.addEventListener("click", () => openSession(result.executionSessionId));
    actions.append(open);
  }
  if (actions.childNodes.length > 0) card.append(actions);
  return card;
}
import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
