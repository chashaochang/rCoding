import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

function cleanText(value) {
  return String(value || "").trim();
}

function cleanHighlights(value) {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim().slice(0, 160))
    .filter(Boolean)
    .slice(0, 5);
}

export function safeGatewayUpdateDocUrl(value) {
  try {
    const url = new URL(cleanText(value));
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "";
  } catch {
    return "";
  }
}

export function gatewayUpdatePresentation({ manifestUpdate, runtimeStatus }) {
  const phase = cleanText(runtimeStatus?.phase);
  const targetVersion = cleanText(
    runtimeStatus?.targetVersion || manifestUpdate?.latestVersion,
  );
  const installedVersion = cleanText(runtimeStatus?.installedVersion);
  const errorMessage = cleanText(runtimeStatus?.errorMessage);
  const details = {
    releaseHighlights: cleanHighlights(manifestUpdate?.releaseHighlights),
    upgradeDocUrl: safeGatewayUpdateDocUrl(manifestUpdate?.upgradeDocUrl),
  };
  const noUpdate = {
    action: "",
    actionLabel: "",
    targetVersion: "",
    busy: false,
    errorMessage: "",
    releaseHighlights: [],
    upgradeDocUrl: "",
  };

  if (runtimeStatus?.supported === false) {
    // 安装能力不代表存在新版；源码部署同版本时不能借目标版本触发更新高亮。
    if (!manifestUpdate?.hasUpdate || !targetVersion) return noUpdate;
    return { action: "", actionLabel: t("请在部署设备上更新"), targetVersion, busy: false,
      errorMessage: t("此 Gateway 不是通过全局 npm 安装，请在部署设备上更新。"), ...details };
  }
  if (phase === "installing") {
    const stageLabel = runtimeStatus?.stage === "checking" ? "正在检查更新"
      : runtimeStatus?.stage === "verifying" ? "正在校验安装" : "正在下载并安装";
    return { action: "", actionLabel: t(stageLabel), targetVersion, busy: true, errorMessage, ...details };
  }
  if (phase === "ready") {
    return { action: "restart", actionLabel: t("重启并生效"), targetVersion, busy: false, errorMessage, ...details };
  }
  if (phase === "restarting") {
    return { action: "", actionLabel: t("正在重启"), targetVersion, busy: true, errorMessage, ...details };
  }
  if (phase === "failed") {
    const canRetryRestart = Boolean(
      installedVersion && installedVersion === targetVersion,
    );
    return {
      action: canRetryRestart ? "restart" : "download",
      actionLabel: t(canRetryRestart ? "重试更新" : "重试下载"),
      targetVersion,
      busy: false,
      errorMessage,
      ...details,
    };
  }
  if (manifestUpdate?.hasUpdate && targetVersion) {
    return {
      action: "download",
      actionLabel: t("下载最新版"),
      targetVersion,
      busy: false,
      errorMessage: "",
      ...details,
    };
  }
  return noUpdate;
}

export function shouldPollGatewayUpdate(status) {
  return status?.phase === "installing" || status?.phase === "restarting";
}
