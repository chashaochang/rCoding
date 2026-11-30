const CONNECTION_QR_WARNING_SECONDS = 20;

export function connectionQrRemainingSeconds(expiresAt, nowMs = Date.now()) {
  const expiresAtMs = Date.parse(String(expiresAt || ""));
  if (!Number.isFinite(expiresAtMs)) {
    return null;
  }
  return Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000));
}

export function formatConnectionQrCountdown(seconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainingSeconds).padStart(2, "0")}`;
}

export function connectionQrCountdownPresentation({
  expiresAt,
  nowMs = Date.now(),
  loading = false,
  refreshFailed = false,
}) {
  const seconds = connectionQrRemainingSeconds(expiresAt, nowMs);
  if (seconds === null) {
    return { seconds: null, countdown: "--:--", label: t("等待加载"), tone: "idle" };
  }
  if (seconds === 0) {
    if (loading) {
      return { seconds, countdown: "00:00", label: t("刷新中"), tone: "refreshing" };
    }
    if (refreshFailed) {
      return { seconds, countdown: "00:00", label: t("刷新失败"), tone: "error" };
    }
    return { seconds, countdown: "00:00", label: t("已过期"), tone: "expired" };
  }
  if (seconds <= CONNECTION_QR_WARNING_SECONDS) {
    return {
      seconds,
      countdown: formatConnectionQrCountdown(seconds),
      label: t("即将过期"),
      tone: "warning",
    };
  }
  return {
    seconds,
    countdown: formatConnectionQrCountdown(seconds),
    label: t("可扫码"),
    tone: "ready",
  };
}
import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
