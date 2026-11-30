import { getConsoleLocale, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

function translationApi(i18n) {
  return {
    locale: i18n?.locale || getConsoleLocale(),
    t: i18n?.t || t,
    tf: i18n?.tf || tf,
  };
}

function localizeApprovalLine(line, api) {
  const prefixes = [
    ["待确认内容：", "待确认内容：{value}"],
    ["触发原因：", "触发原因：{value}"],
    ["处理内容：", "处理内容：{value}"],
  ];
  for (const [prefix, template] of prefixes) {
    if (line.startsWith(prefix)) {
      return api.tf(template, { value: line.slice(prefix.length) });
    }
  }
  return api.t(line);
}

function localizeTimelineProductSummary(view, source, api) {
  const label = String(view?.label || "");
  const details = Array.isArray(view?.details) ? view.details : [];
  if (label === "思考过程" && (source === "正在思考" || source === "思考完成")) {
    return api.t(source);
  }
  if (label === "上下文" && ["上下文已压缩", "上下文已自动压缩", "正在压缩上下文…",
    "上下文压缩失败", "上下文压缩已中断", "对话较长，回答准确性可能下降"].includes(source)) {
    return api.t(source);
  }
  if (
    (label === "任务清单" || details.some((detail) => detail?.title === "任务"))
    && /^(\d+)\/(\d+) 已完成$/.test(source)
  ) {
    const [, completed, total] = source.match(/^(\d+)\/(\d+) 已完成$/) || [];
    return api.tf("已完成 {completed}/{total}", { completed, total });
  }
  const toolStatus = /^(执行中|已完成|失败|已取消)( · .+)?$/.exec(source);
  if (toolStatus && details.some((detail) => [
    "命令", "工作目录", "文件", "查询", "地址", "任务", "输出", "结果",
  ].includes(detail?.title))) {
    return `${api.t(toolStatus[1])}${toolStatus[2] || ""}`;
  }
  if (view?.kind === "error" && source === "执行失败") {
    return api.t(source);
  }
  return null;
}

const GENERIC_REASONING_SUMMARIES = new Set([
  "思考完成",
  "正在思考",
  "思考已中断",
  "思考未完成",
]);

function reasoningDetailSnippet(view) {
  const details = Array.isArray(view?.details) ? view.details : [];
  for (const detail of details) {
    if (detail?.title === "提示") continue;
    const body = String(detail?.body || "").trim();
    if (body) return body;
  }
  return "";
}

function resolveReasoningSummary(view, source, api) {
  const isReasoning = view?.eventType === "reasoning"
    || view?.piEventType === "reasoning"
    || view?.label === "思考"
    || view?.label === "思考过程";
  if (!isReasoning || !GENERIC_REASONING_SUMMARIES.has(source)) {
    return null;
  }
  const snippet = reasoningDetailSnippet(view);
  if (!snippet) {
    return null;
  }
  if (source === "思考已中断" || source === "思考未完成") {
    return `${api.t(source)} · ${snippet}`;
  }
  return snippet;
}

/**
 * 仅翻译 Gateway 自己生成的事件摘要。命令、路径、模型输出和服务端错误正文
 * 没有稳定的产品语义，必须保持原样，避免词典偶然命中后篡改用户数据。
 */
export function localizeSessionEventSummary(view, i18n) {
  const api = translationApi(i18n);
  const source = String(view?.text || "");
  if (!source.trim()) {
    return api.t("事件已更新");
  }
  const reasoningSummary = resolveReasoningSummary(view, source, api);
  if (reasoningSummary != null) {
    return reasoningSummary;
  }
  if (api.locale !== "en") {
    return source;
  }

  const timelineSummary = localizeTimelineProductSummary(view, source, api);
  if (timelineSummary != null) {
    return timelineSummary;
  }

  const id = String(view?.id || "");
  if (
    id.startsWith("approval-requested-")
    || id.startsWith("approval-resolved-")
    || id.startsWith("foreground-approval-")
  ) {
    return source.split("\n").map((line) => localizeApprovalLine(line, api)).join("\n");
  }
  if (
    id.startsWith("finish-")
    || id.startsWith("input-requested-")
    || id.startsWith("input-resolved-")
    || id.startsWith("diff-")
  ) {
    return api.t(source);
  }
  if (id.startsWith("error-") && source === "发生错误") {
    return api.t(source);
  }
  if (id.startsWith("system-") && source === "系统异常事件") {
    return api.t(source);
  }
  if (view?.label === "输出流" && source === "命令执行中") {
    return api.t(source);
  }
  if (id.startsWith("file-change-")) {
    if (source === "文件变更") {
      return api.t(source);
    }
    const countMatch = source.match(/^(.*?) 等 (\d+) 个文件$/);
    if (countMatch) {
      return api.tf("{count} 个文件变更：{files}", {
        count: countMatch[2],
        files: countMatch[1].split("、").join(", "),
      });
    }
    return source.split("、").join(", ");
  }
  return source;
}

/** 详情正文只翻译产品占位和文件数量，真实输出与协议数据保持原样。 */
export function localizeSessionEventDetailBody(detail, i18n) {
  const api = translationApi(i18n);
  const source = String(detail?.body || "");
  if (!source) {
    return api.t("暂无内容");
  }
  if (api.locale !== "en") {
    return source;
  }

  if (detail?.title === "说明" && source === "较长的对话和多次压缩可能影响回答准确性。需要时可新建会话。") {
    return api.t(source);
  }

  if (detail?.title === "摘要") {
    const countMatch = source.match(/^(\d+) 个文件变更$/);
    if (countMatch) {
      return api.tf("{count} 个文件变更", { count: countMatch[1] });
    }
    if (source === "文件变更") {
      return api.t(source);
    }
  }

  const productPlaceholders = new Set([
    "无输出",
    "暂无输出",
    "无明细",
    "无题目明细",
    "无答案明细",
    "无 diff 内容",
  ]);
  return productPlaceholders.has(source) ? api.t(source) : source;
}
