import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export function relayAccessPresentation(status = {}) {
  // relayAccess=null 表示尚未加载；展示边界统一兜底，避免阻断后续状态请求。
  const current = status && typeof status === "object" && !Array.isArray(status)
    ? status
    : {};
  if (!current.configured) {
    return {
      label: t("未配置"),
      tone: "attention",
      detail: t("中继服务尚未配置。"),
      actionLabel: t("开启中继"),
      actionDisabled: true,
    };
  }
  if (!current.enabled) {
    return {
      label: t("已关闭"),
      tone: "",
      detail: t("开启后会自动申请并连接，无需填写凭据。"),
      actionLabel: t("开启中继"),
      actionDisabled: false,
    };
  }
  const states = {
    connected: ["已连接", "ok", "外网访问已可用。"],
    enrolling: ["正在申请", "attention", "正在开通中继服务。"],
    enrollment_failed: [
      "开通受限",
      "risk",
      relayEnrollmentFailureDetail(current.lastErrorCode),
    ],
    connecting: ["正在连接", "attention", "正在连接中继服务。"],
    registering: ["正在连接", "attention", "正在完成远程连接。"],
    reconnecting: ["正在重连", "attention", "连接暂时中断，Gateway 正在自动重连。"],
    authentication_failed: ["连接被拒绝", "risk", "Relay 暂时拒绝连接，请稍后重试或联系管理员。"],
    stopped: ["等待连接", "attention", "Gateway 正在准备中继连接。"],
  };
  const [label, tone, detail] = states[current.connectionState]
    || states.stopped;
  return {
    label: t(label),
    tone,
    detail: t(detail),
    actionLabel: t("关闭中继"),
    actionDisabled: false,
  };
}

function relayEnrollmentFailureDetail(errorCode) {
  const messages = {
    relay_enrollment_rate_limited: "申请过于频繁，请稍后重试。",
    relay_gateway_capacity_reached: "中继服务名额暂时已满。",
    relay_gateway_disabled: "此 Gateway 已被管理员停用。",
    relay_enrollment_identity_conflict: "Gateway 身份校验失败，请联系管理员。",
  };
  return t(messages[errorCode] || "中继服务暂时不可用，Gateway 将自动重试。");
}

export function createRelayAccessController({
  state,
  elements,
  requestJson,
  refreshConnection,
}) {
  let pollTimer = 0;
  let detailsExpanded = true;
  let pendingEnabled = null;

  function setMessage(message = "", tone = "") {
    if (!elements.relayAccessMessage) return;
    elements.relayAccessMessage.textContent = message;
    elements.relayAccessMessage.classList.toggle("ok", tone === "ok");
  }

  function renderRelayAccess() {
    const status = state.relayAccess;
    const presentation = relayAccessPresentation(status);
    elements.relayAccessStatus.textContent = status
      ? presentation.label
      : t(state.relayAccessLoading ? "加载中" : "未加载");
    elements.relayAccessStatus.className = `tag ${status ? presentation.tone : ""}`;
    elements.relayAccessDescription.textContent = status
      ? presentation.detail
      : t("正在读取中继状态。");
    elements.relayAccessConfigured.textContent = status?.configured
      ? t("服务已配置")
      : t("服务未配置");
    elements.relayAccessGatewayId.textContent = status?.gatewayId || "--";
    elements.relayAccessPublicUrl.textContent = status?.publicBaseUrl || "--";
    if (elements.relayAccessSafetyNumber) {
      elements.relayAccessSafetyNumber.textContent = status?.e2eeSafetyNumber || "--";
    }
    const displayedEnabled = pendingEnabled ?? Boolean(status?.enabled);
    elements.relayAccessToggleLabel.textContent = state.relayAccessLoading
      ? t("处理中")
      : presentation.actionLabel;
    elements.relayAccessToggleSwitch.checked = displayedEnabled;
    elements.relayAccessToggleSwitch.setAttribute(
      "aria-checked",
      displayedEnabled ? "true" : "false",
    );
    elements.relayAccessToggleSwitch.setAttribute(
      "aria-label",
      state.relayAccessLoading ? t("中继设置处理中") : presentation.actionLabel,
    );
    elements.relayAccessToggleSwitch.disabled = state.relayAccessLoading
      || presentation.actionDisabled;
    renderRelayAccessDetails();
  }

  function renderRelayAccessDetails() {
    elements.relayAccessDetails.hidden = !detailsExpanded;
    elements.relayAccessDetailsButton.setAttribute(
      "aria-expanded",
      detailsExpanded ? "true" : "false",
    );
    const actionLabel = t(detailsExpanded ? "收起" : "展开");
    // 可见符号保持统一，完整动作通过辅助标签提供给读屏和悬停提示。
    elements.relayAccessDetailsButton.textContent = detailsExpanded ? "-" : "+";
    elements.relayAccessDetailsButton.setAttribute("aria-label", actionLabel);
    elements.relayAccessDetailsButton.title = actionLabel;
  }

  function toggleRelayAccessDetails() {
    detailsExpanded = !detailsExpanded;
    renderRelayAccessDetails();
  }

  async function loadRelayAccess({ force = false, silent = false } = {}) {
    if (!state.token || state.relayAccessLoading) return;
    if (state.relayAccess && !force) {
      renderRelayAccess();
      return;
    }
    state.relayAccessLoading = true;
    if (!silent) state.relayAccessError = "";
    renderRelayAccess();
    try {
      state.relayAccess = await requestJson("/console-api/relay");
    } catch (error) {
      if (!silent) {
        state.relayAccessError = error instanceof Error
          ? error.message
          : t("中继状态读取失败");
        setMessage(state.relayAccessError);
      }
    } finally {
      state.relayAccessLoading = false;
      renderRelayAccess();
    }
  }

  async function toggleRelayAccess(nextEnabled) {
    const current = state.relayAccess;
    if (!current || state.relayAccessLoading) return;
    const enabled = typeof nextEnabled === "boolean"
      ? nextEnabled
      : !current.enabled;
    pendingEnabled = enabled;
    state.relayAccessLoading = true;
    setMessage("");
    renderRelayAccess();
    try {
      state.relayAccess = await requestJson("/console-api/relay", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      const result = relayAccessPresentation(state.relayAccess);
      setMessage(
        enabled
          ? result.detail
          : t("中继已关闭。"),
        enabled && state.relayAccess.connectionState === "connected" ? "ok" : "",
      );
      await refreshConnection();
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : t("中继设置保存失败"),
      );
    } finally {
      pendingEnabled = null;
      state.relayAccessLoading = false;
      renderRelayAccess();
    }
  }

  function startRelayAccessPolling() {
    stopRelayAccessPolling();
    pollTimer = window.setInterval(() => {
      if (!document.hidden && state.view === "system" && state.token) {
        void loadRelayAccess({ force: true, silent: true });
      }
    }, 5000);
  }

  function stopRelayAccessPolling() {
    if (!pollTimer) return;
    window.clearInterval(pollTimer);
    pollTimer = 0;
  }

  return {
    loadRelayAccess,
    renderRelayAccess,
    toggleRelayAccessDetails,
    toggleRelayAccess,
    startRelayAccessPolling,
    stopRelayAccessPolling,
  };
}
