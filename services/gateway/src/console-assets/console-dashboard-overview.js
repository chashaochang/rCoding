import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { createUsageTrendRenderer } from "./console-usage-trend.js?v=provider-token-chart-20261030-million-wide";

const WORKSPACE_RENDER_LIMIT = 40;

export function createDashboardOverviewController({
  state,
  elements,
  selectSession,
  applyView,
  openSessionFilePane,
  renderGatewayVersion,
  renderSessionList,
  renderSessionListSearchState,
  setActivePeriodButton,
  formatNumber,
  formatTokenCount,
  formatFullNumber,
  formatDateTime,
  formatHourLabel,
  sessionDisplayTitle,
  workspaceTail,
  el,
  clearNode,
  emptyState,
  tag,
  renderUsageCalendar,
}) {
  function renderTokenMetric(target, value) {
    if (!target) return;
    target.textContent = formatTokenCount(value);
    target.title = formatFullNumber(value);
  }

  function renderMetricSummary(summary) {
    renderGatewayVersion(summary.gateway);
    elements.updatedAt.textContent = tf("上次更新 {time}", {
      time: formatDateTime(summary.gateway?.timestamp),
    });
    setActivePeriodButton();
  }

  function latestWorkspaceSessions(summary) {
    const latestByWorkspace = new Map();
    for (const workspace of summary.workspaces || []) {
      const workspacePath = workspace.id || "";
      const sessionId = workspace.latestSessionId || "";
      if (!workspacePath || !sessionId) continue;
      latestByWorkspace.set(workspacePath, {
        id: sessionId,
        title: workspace.latestSessionTitle || sessionId,
        workspacePath,
        canResume: workspace.latestSessionCanResume !== false,
        lastUpdatedAt: workspace.latestActivityAt || "",
      });
    }
    return latestByWorkspace;
  }

  function workspaceMatchesSearch(workspace, query) {
    if (!query) return true;
    return [
      workspace.label, workspace.sublabel, workspace.topModel,
      ...(workspace.promptTypes || []).map((item) => item.label),
    ].join(" ").toLowerCase().includes(query);
  }

  function renderWorkspaceRow(workspace, latestSession) {
    const row = el("article", "workspace-row");
    const head = el("div", "workspace-row-head");
    const title = el("div", "workspace-title");
    const workspaceLabel = workspace.label || workspaceTail(workspace.id) || t("未命名工作区");
    const workspacePath = workspace.sublabel || workspace.id || t("未记录路径");
    const titleLabel = el("strong", "", workspaceLabel);
    const pathLabel = el("span", "", workspacePath);
    titleLabel.title = workspaceLabel;
    pathLabel.title = workspacePath;
    title.append(titleLabel, pathLabel);
    const status = el("div", "workspace-status");
    if (Number(workspace.running || 0) > 0) {
      status.append(tag(tf("运行 {count}", { count: formatNumber(workspace.running) }), "ok"));
    }
    if (Number(workspace.pending || 0) > 0) {
      status.append(tag(tf("待处理 {count}", { count: formatNumber(workspace.pending) }), "attention"));
    }
    if (status.childElementCount === 0) {
      status.append(tag(t("空闲")));
    }

    const actions = el("div", "workspace-actions");
    const sessionsButton = el("button", "ghost-button", t("查看会话"));
    sessionsButton.type = "button";
    sessionsButton.dataset.workspaceAction = "sessions";
    sessionsButton.dataset.workspaceId = workspace.id || "";
    const filesButton = el("button", "ghost-button", t("文件"));
    filesButton.type = "button";
    filesButton.dataset.workspaceAction = "files";
    filesButton.dataset.workspaceId = workspace.id || "";
    filesButton.dataset.sessionId = latestSession?.id || "";
    filesButton.disabled = !latestSession?.id;
    actions.append(sessionsButton, filesButton);
    head.append(title, status, actions);

    const promptType = workspace.promptTypes?.[0]?.label || "--";
    const latestTitle = latestSession ? sessionDisplayTitle(latestSession) : "--";
    const metrics = el("div", "workspace-metrics workspace-secondary");
    const metricRows = [
      [t("会话"), formatNumber(workspace.count)],
      ["Token", formatNumber(workspace.tokenTotal)],
      [t("已完成"), formatNumber(workspace.completed)],
      [t("失败"), formatNumber(workspace.failed)],
      [t("常用模型"), workspace.topModel || "--"],
      [t("任务类型"), promptType],

    ];
    for (const [label, value] of metricRows) {
      const item = el("span", "workspace-metric");
      const valueNode = el("span", "workspace-metric-value", value);
      valueNode.title = value;
      item.append(el("small", "", label), valueNode);
      metrics.append(item);
    }

    const activity = el("p", "workspace-latest", latestTitle === "--" ? t("暂无会话") : latestTitle);
    const recent = el("span", "subtle", formatDateTime(workspace.latestActivityAt));
    const details = el("details", "workspace-statistics");
    details.append(el("summary", "", tf("{count} 个会话", { count: formatNumber(workspace.count) })), metrics);
    row.append(head, activity, recent, details);
    return row;
  }

  function renderWorkspaces(summary = state.summary || {}) {
    if (!elements.workspaceList || !elements.workspaceResultCount || !elements.workspaceSearchInput) return;
    elements.workspaceSearchInput.value = state.workspaceSearch;
    clearNode(elements.workspaceList);
    const query = state.workspaceSearch.trim().toLowerCase();
    const rows = (summary.workspaces || []).filter((workspace) => workspaceMatchesSearch(workspace, query));
    const visibleRows = rows.slice(0, WORKSPACE_RENDER_LIMIT);
    elements.workspaceResultCount.textContent = rows.length > visibleRows.length
      ? tf("显示 {visible} / {total} 个", { visible: formatNumber(visibleRows.length), total: formatNumber(rows.length) })
      : tf("{count} 个工作区", { count: formatNumber(rows.length) });
    if (visibleRows.length === 0) {
      elements.workspaceList.append(emptyState(t(query ? "没有匹配的工作区" : "暂无工作区")));
      return;
    }
    const latestByWorkspace = latestWorkspaceSessions(summary);
    for (const workspace of visibleRows) {
      elements.workspaceList.append(renderWorkspaceRow(workspace, latestByWorkspace.get(workspace.id)));
    }
  }

  function openWorkspaceSessions(workspaceId) {
    state.sessionSearch = workspaceId || "";
    state.sessionSearchOpen = Boolean(state.sessionSearch);
    renderSessionListSearchState();
    applyView("sessions");
    renderSessionList();
  }

  async function openWorkspaceFiles(sessionId) {
    if (!sessionId) return;
    state.sessionSearch = "";
    state.sessionSearchOpen = false;
    renderSessionListSearchState();
    applyView("sessions");
    if (state.selectedSessionId !== sessionId) {
      await selectSession(sessionId);
    }
    if (state.selectedSessionId === sessionId) {
      await openSessionFilePane();
    }
  }

  const renderTrendInto = createUsageTrendRenderer({
    el, clearNode, emptyState, t, formatFullNumber, formatHourLabel,
  });

  function renderTrend(summary) {
    renderTrendInto(elements.tokenTrend, summary?.trend || []);
  }

  function renderUsage(summary) {
    setActivePeriodButton();
    if (state.usageAnalytics) {
      renderUsageAnalytics(state.usageAnalytics);
    }
  }

  function renderUsageAnalytics(analytics) {
    if (!analytics) return;
    const trend = Array.isArray(analytics.trend) ? analytics.trend : [];
    const dailyActivity = Array.isArray(analytics.dailyActivity)
      ? analytics.dailyActivity
      : [];
    const providerBreakdown = Array.isArray(analytics.providerBreakdown)
      ? analytics.providerBreakdown
      : [];
    const totalTokens = Number(
      analytics.lifetimeRawTotalTokens
        ?? analytics.tokenBreakdown?.rawTotalTokens
        ?? 0,
    );
    const periodTokens = trend.reduce(
      (total, point) => total + Math.max(
        0,
        Number(point.rawTokens ?? point.effectiveTokens ?? 0),
      ),
      0,
    );
    const sessionCount = providerBreakdown.reduce(
      (total, row) => total + Math.max(0, Number(row.sessionCount || 0)),
      0,
    );
    const sessionValue = providerBreakdown.length > 0 || periodTokens === 0
      ? formatNumber(sessionCount)
      : "--";

    renderTokenMetric(elements.usageTotalTokensCard, totalTokens);
    renderTokenMetric(elements.usageTokensCard, periodTokens);
    elements.usageSessionsCard.textContent = sessionValue;
    elements.usageCacheHitCard.textContent = `${Math.max(
      0,
      Number(analytics.tokenBreakdown?.cacheHitRate || 0),
    ).toLocaleString(undefined, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })}%`;
    elements.updatedAt.textContent = tf("上次更新 {time}", {
      time: formatDateTime(analytics.generatedAt),
    });
    elements.usageTotal.textContent = tf("总计 {count}", {
      count: formatTokenCount(periodTokens),
    });
    renderTrend(analytics);
    renderUsageCalendar(elements.usageCalendar, dailyActivity, {
      formatNumber: formatTokenCount,
    });

    const activeDays = dailyActivity.filter(
      (item) => Number((item.rawTokens ?? item.effectiveTokens) || 0) > 0,
    ).length;
    elements.usageCalendarSummary.textContent = tf("{count} 个活跃日", {
      count: formatNumber(activeDays),
    });
    renderProviderBreakdown(providerBreakdown);
  }

  function renderProviderBreakdown(rows) {
    clearNode(elements.usageProviderBreakdown);
    elements.usageProviderSummary.textContent = tf("{count} 个 Provider", {
      count: formatNumber(rows.length),
    });
    if (rows.length === 0) {
      elements.usageProviderBreakdown.append(
        emptyState(t("当前范围暂无 Provider 明细")),
      );
      return;
    }
    for (const row of rows.slice(0, 64)) {
      const providerLabel = row.label || t("未记录 Provider");
      const sharePercent = Math.min(
        100,
        Math.max(0, Number(row.sharePercent) || 0),
      );
      const item = el("article", "usage-provider-row");
      const heading = el("div", "usage-provider-row-head");
      heading.append(
        el("strong", "", providerLabel),
        el("span", "", `${sharePercent.toLocaleString(undefined, {
          minimumFractionDigits: 1,
          maximumFractionDigits: 1,
        })}%`),
      );
      const progress = el("div", "usage-provider-progress");
      progress.setAttribute("role", "progressbar");
      progress.setAttribute("aria-label", tf("{provider} 用量占比", {
        provider: providerLabel,
      }));
      progress.setAttribute("aria-valuemin", "0");
      progress.setAttribute("aria-valuemax", "100");
      progress.setAttribute("aria-valuenow", String(sharePercent));
      const fill = el("span", "usage-provider-progress-fill");
      fill.style.width = `${sharePercent}%`;
      progress.append(fill);
      const detail = el("small", "", tf("{tokens} Token · {sessions} 个会话", {
        tokens: formatTokenCount(row.rawTokens),
        sessions: formatNumber(row.sessionCount),
      }));
      item.append(heading, progress, detail);
      elements.usageProviderBreakdown.append(item);
    }
  }

  return {
    renderMetricSummary,
    renderUsageAnalytics,
    renderWorkspaces,
    openWorkspaceSessions,
    openWorkspaceFiles,
    renderUsage,
  };
}
