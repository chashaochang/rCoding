import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { bindNativeDialogBackdrop, restoreOverlayFocus } from "./console-overlay.js?v=overlay-20261130";

const LABELS = {
  queued: "排队中", waiting_session: "等待会话空闲", starting_session: "正在创建执行会话", session_missing: "执行会话不可用",
  waiting_approval: "等待授权", model_running: "等待模型输出", tool_running: "正在调用工具", notifying: "正在发送通知",
  notification_retry: "等待通知重试", succeeded: "执行完成", failed: "执行失败", cancelled: "已停止", skipped_busy: "本轮已跳过",
  needs_attention: "需要处理", sending: "发送中", delivered: "已送达", abandoned: "发送失败", running: "进行中", completed: "已完成",
  "user-message": "任务输入", "assistant-message": "模型输出", reasoning: "思考摘要", "tool-call": "工具调用",
  notification: "执行提示", error: "执行错误", todo: "执行计划", compaction: "上下文整理",
};
export function scheduleRunError(code) {
  return t({ assistant_empty_response: "模型未返回回复内容，已尝试恢复一次。请稍后重试或切换模型。",
    assistant_search_required: "模型没有执行所需的联网检索，请重试或切换支持工具调用的模型。",
    assistant_search_failed: "未取得可核验的搜索资料，请调整查询内容后重试。",
    schedule_session_cancelled: "执行会话已停止。可重新运行任务。",
    schedule_runtime_timeout: "任务超过运行时限，已停止。",
    schedule_recovery_limit: "自动恢复已达次数上限，请检查执行详情后重试。",
    schedule_recovery_session_not_found: "原执行会话已不存在，请重新运行任务。",
    schedule_recovery_failed: "任务恢复失败，请检查配置后重试。",
    schedule_session_failed: "模型执行失败，请查看下方执行记录。",
    schedule_session_requires_approval: "任务需要授权，请打开执行会话处理。",
    schedule_provider_unavailable: "Provider 已停用或不可用，请重新选择",
    ilink_session_expired: "微信登录已失效，请重新扫码连接。",
    ilink_send_failed: "微信未接受这次发送，请先给机器人发一条新消息后测试；仍失败时可重新扫码连接。",
    ilink_context_required: "请先在微信中给机器人发一条消息（例如“你好”），然后点击“检查连接”。",
    ilink_network_error: "暂时无法访问微信服务，请检查网络后重试。",
    ilink_context_expired: "微信发送上下文已失效，请在微信中给机器人发一条消息后重试。",
    ilink_rate_limited: "微信发送频率或额度受限，请稍后重试。",
  }[code] || "执行遇到问题，请查看详细记录。");
}

export function scheduleSearchSummary(search) {
  if (!search) return "";
  if (search.state === "searched") return tf("已搜索 {count} 次，取得来源 {success} 次", { count: search.count, success: search.successCount });
  if (search.state === "reused") return tf("沿用本话题近期检索资料 {count} 份", { count: search.reusedCount });
  return t({ searching: "正在联网检索", failed: "已尝试搜索，未取得可用来源", disabled: "按要求未联网",
    not_searched: "本次未调用搜索", observed: "执行记录中有搜索调用，完整检索状态未知",
    unknown: "历史记录不足，无法确认检索状态" }[search.state] || "");
}
export function createConsoleScheduleRunDetails({ requestJson, openSession, renderMarkdown, copyText = () => {}, documentRef = document, windowRef = window }) {
  const el = (tag, cls = "", content = "") => {
    const node = documentRef.createElement(tag); node.className = cls; node.textContent = content; return node;
  };
  const button = (label, handler) => {
    const node = el("button", "ghost-button", t(label)); node.type = "button";
    node.dataset.i18n = label; node.addEventListener("click", handler); return node;
  };
  const dialog = el("dialog", "schedule-run-details"); dialog.id = "scheduleRunDetailsDialog";
  dialog.setAttribute("aria-labelledby", "scheduleRunDetailsTitle");
  const title = el("h2", "", t("执行详情")); title.id = "scheduleRunDetailsTitle";
  const closeButton = button("关闭", () => close());
  const header = el("header", "schedule-run-details-header"); header.append(title, closeButton);
  const content = el("div", "schedule-run-details-content");
  const outcome = el("p", "schedule-run-outcome"); outcome.setAttribute("role", "status");
  const diagnostics = el("details", "schedule-run-diagnostics form-options");
  diagnostics.append(el("summary", "", t("执行信息")));
  const output = el("section", "schedule-run-output");
  const outputHeader = el("div", "schedule-run-output-header");
  const outputTitle = el("h3", "", t("执行结果"));
  const copyResult = button("复制结果", () => copyText(outputText));
  const outputNote = el("p", "subtle");
  const outputBody = el("div", "schedule-run-output-body");
  outputHeader.append(outputTitle, copyResult); output.append(outputHeader, outputNote, outputBody);
  const status = el("section", "schedule-run-details-summary");
  const error = el("p", "schedule-run-details-error"); error.setAttribute("role", "status");
  const searchSummary = el("p", "subtle schedule-run-search");
  const deliveries = el("section", "schedule-run-details-deliveries");
  const historyTitle = el("h3", "", t("执行记录"));
  historyTitle.dataset.i18n = "执行记录";
  const historyNote = el("p", "subtle");
  const timeline = el("div", "schedule-run-details-timeline");
  const footer = el("footer", "schedule-run-details-actions");
  const older = button("更早记录", () => void load(nextBefore));
  const latest = button("查看最新", () => void load());
  const refreshButton = button("刷新", () => void load(cursor));
  const sessionButton = button("查看执行会话", () => { const id = snapshot?.run?.sessionId; close(); if (id) openSession(id); });
  const logActions = el("div", "schedule-run-log-actions"); logActions.append(older, latest);
  footer.append(refreshButton, sessionButton);
  diagnostics.append(status);
  content.append(outcome, error, searchSummary, output, diagnostics, deliveries, historyTitle, logActions, historyNote, timeline);
  dialog.append(header, content, footer); documentRef.body.append(dialog);
  let runId = "", generation = 0, timer = 0, loading = false, cursor, nextBefore, snapshot, returnFocus, renderedEntries = "";
  let outputText = "", outputRevision = "";
  const date = (value) => value ? new Date(value).toLocaleString() : "--";
  const label = (value) => t(LABELS[value] || value || "--");
  const duration = (seconds) => tf("{seconds} 秒", { seconds: Math.max(0, Math.round(seconds || 0)) });
  function stopTimer() { windowRef.clearTimeout(timer); timer = 0; }
  function close() {
    generation++; stopTimer(); runId = ""; loading = false; snapshot = null;
    dialog.close(); returnFocus?.isConnected && returnFocus.focus();
  }
  function field(name, value) {
    const node = el("div", "schedule-run-details-field"); node.append(el("span", "subtle", t(name)), el("strong", "", value)); return node;
  }
  function renderSummary(data) {
    const run = data.run || {};
    const notifications = data.notifications || [];
    const delivered = notifications.filter((item) => item.status === "delivered").length;
    const failed = notifications.some((item) => ["failed", "abandoned"].includes(item.status));
    const notificationSummary = !notifications.length ? t("暂无通知投递记录")
      : delivered === notifications.length ? t("通知已全部送达")
        : tf("通知已送达 {completed}/{total}", { completed: delivered, total: notifications.length }) + (failed ? ` · ${t("需检查通知")}` : "");
    outcome.textContent = `${label(data.phase || run.status)} · ${notificationSummary}`;
    outcome.classList.toggle("needs-attention", failed || ["failed", "needs_attention"].includes(run.status) || data.phase === "waiting_approval");
    sessionButton.dataset.i18n = data.phase === "waiting_approval" ? "处理授权" : "查看执行会话";
    sessionButton.textContent = t(sessionButton.dataset.i18n);
    title.textContent = `${t("执行详情")} · ${data.scheduleName || ""}`;
    status.replaceChildren(field("当前阶段", `${label(data.phase)}${data.currentTool ? ` · ${data.currentTool}` : ""}`),
      field("Provider / 模型", `${run.providerDisplayName || "--"} / ${run.model || "--"}`),
      field("开始时间", date(run.startedAt)), field("已用时间", duration(data.elapsedSeconds)),
      field("最近活动", date(data.lastActivityAt)));
    if (run.finishedAt) status.append(field("结束时间", date(run.finishedAt)));
    if (data.refresh) status.append(field("活动间隔", tf("已 {seconds} 秒无新活动", { seconds: data.activityAgeSeconds || 0 })));
    if (run.recoveryCount) {
      status.append(field("自动恢复", tf("已恢复 {count} 次", { count: run.recoveryCount })));
      status.append(field("恢复原因", t(run.recoveryReason === "gateway_restart" ? "服务重启" : "执行会话丢失")));
    }
    const failure = data.failure;
    error.textContent = failure?.message
      ? (["assistant_empty_response", "assistant_search_required", "assistant_search_failed"].includes(failure.code) ? scheduleRunError(failure.code) : failure.message)
      : run.errorCode ? scheduleRunError(run.errorCode) : "";
    error.hidden = !error.textContent;
    searchSummary.textContent = scheduleSearchSummary(data.search); searchSummary.hidden = !searchSummary.textContent;
    if (failure?.code || run.errorCode) status.append(field("错误代码", [failure?.code, run.errorCode].filter(Boolean).join(" · ")));
    deliveries.replaceChildren(el("h3", "", t("通知投递")));
    if (!data.notifications?.length) deliveries.append(el("p", "subtle", t("暂无通知投递记录")));
    for (const delivery of data.notifications || []) {
      const row = el("div", "schedule-run-delivery");
      row.append(el("strong", "", `${delivery.name} · ${delivery.status === "failed" ? t("等待重试") : label(delivery.status)}`));
      if (!delivery.historyOnly) row.append(el("span", "subtle", tf("已尝试 {count} 次", { count: delivery.attemptCount })));
      if (delivery.chunkCount) row.append(el("span", "", tf("已确认 {completed} / {total} 段", { completed: delivery.completedChunks || 0, total: delivery.chunkCount })));
      if (delivery.nextAttemptAt) row.append(el("span", "subtle", `${t("下次尝试")}：${date(delivery.nextAttemptAt)}`));
      if (delivery.deliveredAt && delivery.status === "delivered") row.append(el("span", "subtle", `${t("送达时间")}：${date(delivery.deliveredAt)}`));
      if (delivery.errorCode && delivery.status !== "delivered") row.append(el("span", "", `${scheduleRunError(delivery.errorCode)} (${delivery.errorCode})`));
      deliveries.append(row);
    }
    sessionButton.hidden = !run.sessionId || ["session_removed", "session_missing"].includes(data.historyState);
  }
  function renderOutput(data) {
    const result = data.result || { source: data.run?.resultSummary ? "summary" : "empty", content: data.run?.resultSummary || "" };
    // 通知重试或翻日志页时结果未变，不重建正文，保留选择、滚动及复制内容。
    if (result.unchanged || (result.revision && result.revision === outputRevision)) return;
    outputRevision = result.revision || ""; outputText = typeof result.content === "string" ? result.content : "";
    outputTitle.textContent = t(result.source === "summary" ? "结果摘要" : "执行结果");
    const note = result.source === "pending" ? "任务尚未结束，结果生成后会显示在这里。"
      : result.source === "summary" ? "完整正文已不可用，以下为本次结果摘要。"
        : result.source === "empty" ? "本次执行没有可显示的输出，请查看执行状态和记录。"
          : data.run?.status !== "succeeded" ? "本次执行未完成，以下为已生成的内容。" : "";
    const notes = [note];
    if (result.truncated) notes.push(sessionButton.hidden ? "结果较长，以下显示已保存的部分。"
      : "结果较长，以下显示已保存的部分；可在执行会话中查看完整内容。");
    outputNote.textContent = notes.filter(Boolean).map((value) => t(value)).join(" ");
    outputNote.hidden = !outputNote.textContent;
    copyResult.hidden = !outputText;
    outputBody.replaceChildren();
    if (outputText) outputBody.append(renderMarkdown ? renderMarkdown(outputText, { sessionId: data.run?.sessionId }) : el("pre", "", outputText));
    outputBody.hidden = !outputText;
  }
  function renderTimeline(data) {
    if (data.historyUnchanged) return;
    const signature = JSON.stringify([data.entries, data.historyState]);
    if (signature === renderedEntries) return;
    renderedEntries = signature;
    const scrollTop = content.scrollTop;
    const focused = documentRef.activeElement?.closest?.("details[data-entry-id]")?.dataset.entryId;
    const opened = new Set([...timeline.querySelectorAll("details[open]")].map((node) => node.dataset.entryId));
    timeline.replaceChildren();
    historyNote.textContent = t({ session_removed: "执行会话已清理，保留本次结果与通知状态。",
      session_missing: "执行会话不存在，尚无可读取的执行记录。", not_started: "执行会话尚未创建。", empty: "尚未收到执行记录。" }[data.historyState] || "");
    for (const entry of data.entries || []) {
      const item = el("details", "schedule-run-entry"); item.dataset.entryId = entry.id; item.open = opened.has(entry.id);
      const summary = el("summary"); summary.append(el("strong", "", entry.kind === "tool-call" ? entry.title : label(entry.kind)),
        el("span", "subtle", `${entry.status ? label(entry.status) + " · " : ""}${date(entry.timestamp)}`));
      item.append(summary, el("pre", "", entry.detail || t("等待更多执行信息"))); timeline.append(item);
    }
    if (focused) [...timeline.querySelectorAll("details")].find((node) => node.dataset.entryId === focused)?.querySelector("summary")?.focus({ preventScroll: true });
    content.scrollTop = scrollTop;
    nextBefore = data.nextBeforeSequence; older.disabled = !data.hasMore; latest.disabled = !cursor;
  }
  async function load(before, auto = false) {
    if (!runId || loading || !dialog.open || (auto && documentRef.hidden)) return;
    stopTimer(); loading = true;
    const version = generation;
    older.disabled = true; refreshButton.disabled = true; latest.disabled = true;
    try {
      // 查看旧页时自动刷新仅更新概况；历史页和已展开内容保持原位。
      const params = new URLSearchParams({ limit: "50" });
      if (!auto && before) params.set("beforeSequence", String(before));
      if (auto && !cursor && snapshot?.historyRevision) params.set("knownRevision", snapshot.historyRevision);
      if (outputRevision) params.set("knownResultRevision", outputRevision);
      const data = await requestJson(`/schedule-runs/${encodeURIComponent(runId)}/details?${params}`);
      if (version !== generation) return;
      snapshot = data; renderSummary(data); renderOutput(data);
      if (!auto || !cursor) { if (!auto) cursor = before; renderTimeline(data); }
    } catch {
      if (version === generation) { error.textContent = t("执行详情加载失败，请刷新重试。"); error.hidden = false; }
    } finally {
      if (version === generation) {
        loading = false; refreshButton.disabled = false; older.disabled = !nextBefore; latest.disabled = !cursor;
        if (dialog.open && !documentRef.hidden && (!snapshot || snapshot.refresh)) timer = windowRef.setTimeout(() => void load(undefined, true), 2_000);
      }
    }
  }
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); close(); });
  bindNativeDialogBackdrop(dialog, close);
  documentRef.addEventListener("visibilitychange", () => { stopTimer(); if (!documentRef.hidden && runId) void load(undefined, true); });
  return {
    open(id, trigger) {
      close(); renderedEntries = ""; runId = id; cursor = undefined; nextBefore = undefined; returnFocus = trigger;
      outputText = ""; outputRevision = ""; outputBody.replaceChildren(); outputBody.hidden = true;
      outputTitle.textContent = t("执行结果"); outputNote.hidden = false;
      outputNote.textContent = t("正在加载执行结果…"); copyResult.hidden = true;
      outcome.textContent = t("正在加载执行结果…"); diagnostics.open = false;
      status.replaceChildren(); deliveries.replaceChildren(); timeline.replaceChildren(); error.textContent = ""; error.hidden = true;
      searchSummary.textContent = ""; searchSummary.hidden = true;
      historyNote.textContent = t("正在加载执行记录…"); title.textContent = t("执行详情"); sessionButton.hidden = true;
      dialog.showModal(); closeButton.focus(); void load();
    }, close,
  };
}
