import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { connectionQrCountdownPresentation } from "./console-connection-qr.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export function createConnectionPageController({
  state, elements, requestJson, formatDateTime,
  el, clearNode, emptyState, tag,
}) {
  let connectionQrCountdownTimer = 0;
  let connectionQrAutoRefreshExpiresAt = "";
  let connectionQrRefreshFailed = false;
  let connectionDetailsExpanded = true;

  function renderConnectionDetails() {
    elements.connectionDetails.hidden = !connectionDetailsExpanded;
    elements.connectionDetailsButton.setAttribute(
      "aria-expanded",
      connectionDetailsExpanded ? "true" : "false",
    );
    const actionLabel = t(connectionDetailsExpanded ? "收起" : "展开");
    // Gateway 页统一使用加减号，避免不同模块出现多套折叠视觉语言。
    elements.connectionDetailsButton.textContent = connectionDetailsExpanded ? "-" : "+";
    elements.connectionDetailsButton.setAttribute("aria-label", actionLabel);
    elements.connectionDetailsButton.title = actionLabel;
  }

  function toggleConnectionDetails() {
    connectionDetailsExpanded = !connectionDetailsExpanded;
    renderConnectionDetails();
  }

  function connectionStatusText(status) {
    switch (status) {
      case "ok": return t("可用");
      case "missing": return t("未就绪");
      case "unavailable": return t("不可用");
      default: return "--";
    }
  }

  function connectionStatusTone(status) {
    if (status === "ok") return "ok";
    if (status === "missing") return "attention";
    if (status === "unavailable") return "risk";
    return "";
  }

  function setConnectionMessage(message = "", tone = "") {
    if (!elements.connectionError) return;
    elements.connectionError.textContent = message;
    elements.connectionError.classList.toggle("ok", tone === "ok");
  }

  function renderQrSvg(target, svg) {
    clearNode(target);
    if (!svg) { target.append(emptyState(t("二维码暂不可用"))); return; }
    target.innerHTML = svg;
  }

  function renderGatewayConnectionQr(connection) {
    const uri = connection?.qr?.gatewayConnectUri || "";
    if (elements.gatewayConnectionQr.dataset.uri === uri && uri) return;
    renderQrSvg(elements.gatewayConnectionQr, connection?.qr?.gatewayConnectSvg);
    elements.gatewayConnectionQr.dataset.uri = uri;
  }

  function stopConnectionQrCountdown() {
    if (!connectionQrCountdownTimer) return;
    window.clearInterval(connectionQrCountdownTimer);
    connectionQrCountdownTimer = 0;
  }

  function renderConnectionQrCountdown() {
    const expiresAt = state.connection?.qr?.expiresAt;
    const presentation = connectionQrCountdownPresentation({
      expiresAt,
      loading: state.connectionLoading,
      refreshFailed: connectionQrRefreshFailed,
    });
    elements.connectionQrCountdown.textContent = presentation.countdown;
    elements.connectionQrCountdownStatus.textContent = presentation.label;
    elements.connectionQrExpiry.className = `connection-qr-expiry ${presentation.tone}`;
    if (presentation.seconds === 0 && expiresAt && !state.connectionLoading
        && !connectionQrRefreshFailed && connectionQrAutoRefreshExpiresAt !== expiresAt) {
      connectionQrAutoRefreshExpiresAt = expiresAt;
      void loadConnection({ force: true, auto: true });
    }
  }

  function syncConnectionQrCountdown() {
    stopConnectionQrCountdown();
    if (document.hidden || state.view !== "gateway" || !state.token || !state.connection?.qr?.expiresAt) return;
    renderConnectionQrCountdown();
    connectionQrCountdownTimer = window.setInterval(() => { renderConnectionQrCountdown(); }, 1000);
  }

  function renderConnectionUrlItem(label, value) {
    const item = el("div", "connection-url-item");
    item.append(el("span", "", label), el("strong", "", value || "--"));
    const actions = el("div", "connection-download-actions");
    const copy = el("button", "ghost-button", t("复制"));
    copy.type = "button";
    copy.disabled = !value;
    copy.addEventListener("click", () => copyConnectionValue(value, t("已复制地址")));
    actions.append(copy);
    item.append(actions);
    return item;
  }

  function renderConnectionStatusItem(label, value, status = "ok") {
    const item = el("div", "connection-status-item");
    item.append(el("strong", "", label), tag(value || connectionStatusText(status), connectionStatusTone(status)));
    return item;
  }

  function renderConnectionPage() {
    renderConnectionDetails();
    if (elements.connectionRefreshButton) {
      elements.connectionRefreshButton.disabled = state.connectionLoading;
      elements.connectionRefreshButton.textContent = t(state.connectionLoading ? "刷新中" : "刷新连接信息");
    }
    clearNode(elements.connectionUrlList);
    clearNode(elements.connectionStatusGrid);
    if (state.connectionError) {
      setConnectionMessage(state.connectionError);
    } else if (!elements.connectionError?.classList.contains("ok")) {
      setConnectionMessage("");
    }
    const connection = state.connection;
    if (!connection) {
      elements.connectionGatewayStatus.textContent = t(state.connectionLoading ? "加载中" : "未加载");
      elements.connectionGatewayStatus.className = `tag ${state.connectionLoading ? "attention" : ""}`;
      elements.connectionPrimaryUrl.textContent = "--";
      elements.connectionUrlList.append(emptyState(t(state.connectionLoading ? "正在加载连接信息" : "连接信息未加载")));
      elements.connectionStatusGrid.append(emptyState(t("服务状态未加载")));
      renderGatewayConnectionQr(null);
      renderConnectionQrCountdown();
      elements.connectionSampledAt.textContent = "--";
      return;
    }
    // 下载资源是否落在本机不影响 Gateway 连接能力，连接成功即展示可连接。
    elements.connectionGatewayStatus.textContent = t("可连接");
    elements.connectionGatewayStatus.className = "tag ok";
    const primaryUrl = connection.urls?.primary || connection.urls?.current || "";
    elements.connectionPrimaryUrl.textContent = primaryUrl || "--";
    elements.connectionSampledAt.textContent = formatDateTime(connection.sampledAt);
    renderGatewayConnectionQr(connection);
    renderConnectionQrCountdown();
    elements.connectionUrlList.append(
      renderConnectionUrlItem(t("当前浏览器地址"), connection.urls?.current),
      renderConnectionUrlItem(t("本机地址"), connection.urls?.local),
    );
    const lanUrls = connection.urls?.lan || [];
    if (lanUrls.length === 0) {
      elements.connectionUrlList.append(emptyState(t("暂无局域网地址")));
    } else {
      lanUrls.forEach((url, index) => {
        elements.connectionUrlList.append(renderConnectionUrlItem(tf("局域网地址 {index}", { index: index + 1 }), url));
      });
    }
    elements.connectionStatusGrid.append(
      renderConnectionStatusItem("Gateway", `${connection.gateway?.name || "Gateway"} · ${connection.gateway?.version || "--"}`, "ok"),
      renderConnectionStatusItem(t("监听端口"), `${connection.gateway?.host || "0.0.0.0"}:${connection.gateway?.port || "--"}`, "ok"),
    );
  }

  async function loadConnection({ force = false, auto = false } = {}) {
    if (!state.token || state.connectionLoading) return;
    if (state.connection && !force) {
      renderConnectionPage();
      syncConnectionQrCountdown();
      return;
    }
    state.connectionLoading = true;
    state.connectionError = "";
    connectionQrRefreshFailed = false;
    renderConnectionPage();
    try {
      const previousExpiresAt = state.connection?.qr?.expiresAt || "";
      state.connection = await requestJson("/console-api/connection");
      if (state.connection?.qr?.expiresAt !== previousExpiresAt) {
        connectionQrAutoRefreshExpiresAt = "";
      }
    } catch (error) {
      connectionQrRefreshFailed = auto && Boolean(state.connection);
      state.connectionError = connectionQrRefreshFailed
        ? t("二维码刷新失败，请手动重试。")
        : error instanceof Error ? error.message : t("连接信息加载失败");
    } finally {
      state.connectionLoading = false;
      renderConnectionPage();
      syncConnectionQrCountdown();
    }
  }

  function copyConnectionValue(value, successMessage) {
    if (!value || !navigator.clipboard) {
      setConnectionMessage(t("当前浏览器不支持复制，请手动选择文本。"));
      return;
    }
    navigator.clipboard.writeText(value).then(
      () => {
        setConnectionMessage(successMessage, "ok");
        window.clearTimeout(copyConnectionValue.timer);
        copyConnectionValue.timer = window.setTimeout(() => setConnectionMessage(""), 2600);
      },
      () => setConnectionMessage(t("复制失败，请手动选择文本。")),
    );
  }

  function statusLabel(status) {
    switch (status) {
      case "starting": return t("启动中");
      case "running": return t("执行中");
      case "waiting-approval": return t("待授权");
      case "completed": return t("已完成");
      case "failed": return t("失败");
      case "cancelled": return t("已取消");
      default: return "--";
    }
  }

  return {
    loadConnection, copyConnectionValue, statusLabel,
    stopConnectionQrCountdown, syncConnectionQrCountdown,
    renderConnectionPage, toggleConnectionDetails,
  };
}
