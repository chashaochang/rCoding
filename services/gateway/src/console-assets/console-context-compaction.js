const NATIVE_ADVISORY = "Heads up: Long threads and multiple compactions can cause the model to be less accurate. Start a new thread when possible to keep threads small and targeted.";
export const COMPACTION_NOTE = "较长的对话和多次压缩可能影响回答准确性。需要时可新建会话。";

export function isCompactionAdvisory(text) {
  // 只处理已核对的原生提醒，不把包含 compact 的任意警告或用户正文改写。
  return String(text || "").replace(/\s+/g, " ").trim() === NATIVE_ADVISORY;
}

export function contextCompactionView(item, common) {
  const status = item.status || "completed"; // 旧 Timeline 只有完成摘要。
  const text = status === "running" ? "正在压缩上下文…"
    : status === "failed" ? "上下文压缩失败"
      : status === "cancelled" ? "上下文压缩已中断"
        : item.trigger === "auto" ? "上下文已自动压缩" : "上下文已压缩";
  const summary = String(item.summary || "").trim();
  const summaryContent = item.summaryContent;
  const tokensBefore = Number.isSafeInteger(item.tokensBefore) && item.tokensBefore >= 0 ? item.tokensBefore : null;
  return {
    ...common, kind: status === "failed" ? "error" : "event", label: "上下文", text,
    eventType: `context/compaction/${status}`, compactionStatus: status,
    tone: status === "failed" ? "danger" : "",
    details: [
      ...(status === "completed" && tokensBefore !== null ? [{ title: "压缩前", body: `${tokensBefore} tokens` }] : []),
      ...(status === "completed" ? [{ title: "说明", body: COMPACTION_NOTE, expanded: false }] : []),
      ...(summary && summary !== text && summary !== "上下文已压缩"
        ? [{ title: "压缩摘要", body: summary.slice(0, 4000), expanded: false, format: 'markdown', agentContent: summaryContent }] : []),
      ...(item.summaryTruncated ? [{ title: "提示", body: summaryContent
        ? "摘要较长，已显示预览" : "摘要预览已截断，完整内容未保留" }] : []),
      ...(item.error ? [{ title: "失败原因", body: String(item.error).slice(0, 2000), expanded: false }] : []),
    ],
  };
}

export function compactionAdvisoryView(common) {
  return {
    ...common, kind: "event", label: "上下文",
    text: "对话较长，回答准确性可能下降", tone: "warning",
    eventType: "context/compaction-advisory",
    details: [{ title: "说明", body: COMPACTION_NOTE, expanded: false }],
  };
}
