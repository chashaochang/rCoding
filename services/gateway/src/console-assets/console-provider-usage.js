const SUPPORTED_UNITS = new Set(["USD", "CNY", "TOKENS", "CUSTOM"]);

export function providerUsagePresentation(payload) {
  const usage = payload && typeof payload === "object" ? payload : {};
  const providerName = String(usage.providerName || t("当前 Provider")).trim();
  const fetchedAt = validDate(usage.fetchedAt);
  if (usage.supported !== true) {
    return {
      supported: false,
      providerName,
      quota: t("暂不支持"),
      used: "--",
      remaining: null,
      expiresAt: null,
      fetchedAt,
      progressPercent: null,
    };
  }

  const unit = normalizeProviderUsageUnit(usage.unit);
  const unlimited = usage.unlimited === true;
  const limit = unlimited ? null : finiteNumber(usage.limit);
  const used = finiteNumber(usage.used);
  const remaining = unlimited ? null : finiteNumber(usage.remaining);
  const progressPercent = limit !== null && limit > 0 && used !== null
    ? Math.min(100, Math.max(0, (used / limit) * 100))
    : null;

  return {
    supported: true,
    providerName,
    quota: unlimited ? t("不限额") : formatProviderUsageAmount(limit, unit, usage.unitSymbol),
    used: formatProviderUsageAmount(used, unit, usage.unitSymbol),
    remaining: unlimited ? null : formatProviderUsageAmount(remaining, unit, usage.unitSymbol),
    expiresAt: validEpochSeconds(usage.expiresAt),
    fetchedAt,
    progressPercent,
  };
}

export function formatProviderUsageAmount(value, unitValue, customSymbol) {
  const number = finiteNumber(value);
  if (number === null) {
    return "--";
  }
  const unit = normalizeProviderUsageUnit(unitValue);
  if (unit === "TOKENS") {
    return `${formatCompactNumber(number)} Token`;
  }
  const symbol = unit === "USD"
    ? "$"
    : unit === "CNY"
      ? "¥"
      : String(customSymbol || "").trim().slice(0, 8);
  const digits = Math.abs(number) < 1 ? 4 : 2;
  const formatted = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(number);
  return symbol ? `${symbol}${formatted}` : formatted;
}

export function providerUsagePanelPresentation(payload, options = {}) {
  const usage = payload && typeof payload === "object" ? payload : {};
  const providerName = String(usage.providerName || t("当前 Provider")).trim();
  const fetchedAt = validDate(usage.fetchedAt);
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const stale = fetchedAt
    ? now - Date.parse(fetchedAt) > 60_000
    : false;
  const base = {
    providerName,
    fetchedAt,
    stale,
    status: stale ? t("数据可能已过期") : t("额度状态"),
    summary: "",
    meta: "",
    message: "",
    rows: [],
    progressPercent: null,
  };

  if (usage.kind === "rate-limits") {
    const windows = Array.isArray(usage.windows) ? usage.windows : [];
    const rows = windows.flatMap((window) => {
      const usedPercent = finiteNumber(window?.usedPercent);
      if (usedPercent === null) return [];
      const progressPercent = Math.min(100, Math.max(0, usedPercent));
      return [{
        label: providerRateLimitWindowLabel(window),
        value: tf("已用 {percent}%", { percent: formatPlainNumber(progressPercent) }),
        detail: window?.resetsAt
          ? tf("{time} 重置", { time: formatEpochDateTime(window.resetsAt) })
          : "",
        progressPercent,
      }];
    });
    return {
      ...base,
      state: "ready",
      summary: titleCase(usage.planType || usage.accountType || "Codex"),
      meta: Number.isFinite(Number(usage.resetCreditsAvailable))
        ? tf("重置额度 {count} 次", { count: Number(usage.resetCreditsAvailable) })
        : "",
      rows,
      message: rows.length === 0 ? t("暂未返回额度周期") : "",
    };
  }

  if (usage.kind === "balance") {
    const unit = normalizeProviderUsageUnit(usage.unit);
    const unlimited = usage.unlimited === true;
    const limit = unlimited ? null : finiteNumber(usage.limit);
    const used = finiteNumber(usage.used);
    const remaining = unlimited ? null : finiteNumber(usage.remaining);
    const progressPercent = limit !== null && limit > 0 && used !== null
      ? Math.min(100, Math.max(0, (used / limit) * 100))
      : null;
    return {
      ...base,
      state: "ready",
      summary: unlimited ? t("不限额") : t("API Key 额度"),
      rows: [
        {
          label: t("额度"),
          value: unlimited
            ? t("不限额")
            : formatProviderUsageAmount(limit, unit, usage.unitSymbol),
        },
        {
          label: t("已用"),
          value: formatProviderUsageAmount(used, unit, usage.unitSymbol),
        },
        ...(!unlimited ? [{
          label: t("剩余"),
          value: formatProviderUsageAmount(remaining, unit, usage.unitSymbol),
        }] : []),
      ],
      meta: usage.expiresAt
        ? tf("{time} 到期", { time: formatEpochDateTime(usage.expiresAt) })
        : "",
      progressPercent,
    };
  }

  if (usage.kind === "unsupported") {
    return {
      ...base,
      state: "unsupported",
      status: t("暂不支持"),
      message: providerUsageUnsupportedMessage(usage.reason),
    };
  }

  return {
    ...base,
    state: "error",
    status: t("读取失败"),
    message: t("暂时无法读取额度信息"),
  };
}

function providerUsageUnsupportedMessage(reason) {
  switch (reason) {
    case "disabled":
      return t("Provider 已停用");
    case "not_configured":
      return t("请先完成 Provider 配置");
    case "not_available":
      return t("当前 Provider 暂不支持主动查询额度");
    default:
      return t("当前服务不支持额度查询");
  }
}

function providerRateLimitWindowLabel(window) {
  const minutes = finiteNumber(window?.windowDurationMins);
  if (minutes === 300) return t("5 小时窗口");
  if (minutes === 10_080) return t("7 天窗口");
  if (minutes !== null && minutes > 0) {
    if (minutes % 1_440 === 0) {
      return tf("{count} 天窗口", { count: formatPlainNumber(minutes / 1_440) });
    }
    if (minutes % 60 === 0) {
      return tf("{count} 小时窗口", { count: formatPlainNumber(minutes / 60) });
    }
  }
  return t(window?.period === "secondary" ? "次级窗口" : "主要窗口");
}

function formatEpochDateTime(value) {
  const iso = validEpochSeconds(value);
  if (!iso) return "--";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function formatPlainNumber(value) {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
}

function titleCase(value) {
  const text = String(value || "").trim();
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : "";
}

function normalizeProviderUsageUnit(value) {
  const unit = String(value || "USD").trim().toUpperCase();
  return SUPPORTED_UNITS.has(unit) ? unit : "USD";
}

function formatCompactNumber(value) {
  const number = Math.max(0, value);
  for (const [divisor, suffix] of [[1_000_000_000, "B"], [1_000_000, "M"], [1_000, "K"]]) {
    if (number >= divisor) {
      return `${(number / divisor).toFixed(2).replace(/\.0+$/, "").replace(/(\.\d*[1-9])0+$/, "$1")}${suffix}`;
    }
  }
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(number);
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validDate(value) {
  const date = new Date(value || "");
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function validEpochSeconds(value) {
  const seconds = finiteNumber(value);
  if (seconds === null || seconds <= 0) {
    return null;
  }
  return new Date(Math.trunc(seconds) * 1000).toISOString();
}
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
