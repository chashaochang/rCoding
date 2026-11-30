import { structuredEventFields } from "./console-agent-tool-detail.js?v=app-event-policy-20261021-process-tones-20261030";

// Pi 快照独立渲染：输出是替换而非追加，未知退出码不能显示为成功。
export function piEventView(message, payload) {
  const data = payload.jsonPayload || {};
  const common = { ...structuredEventFields(data), sessionId: message.sessionId || payload.sessionId || "", timestamp: message.timestamp, kind: "event", turnId: data.turnId, piEventType: payload.eventType, piStatus: data.status };
  if (payload.eventType === "pi-agent/toolSnapshot") {
    const status = data.status === "inProgress" ? "执行中" : data.status === "failed" ? "执行失败" : data.status === "cancelled" ? "已取消" : "执行完成";
    return { ...common, eventType: "tool-call", id: `pi-tool-${data.turnId}-${data.itemId}`, label: data.toolName || "工具执行",
      text: `${status}：${data.command || data.path || data.toolName || "工具"}`,
      tone: data.status === "failed" ? "danger" : "muted",
      details: [
        ...(data.command ? [{ title: "命令", body: data.command }] : []),
        ...(data.path ? [{ title: "路径", body: data.path }] : []),
        { title: "输出", body: data.output || "暂无输出", agentContent: data.outputContent },
        ...(data.outputTruncated ? [{ title: '提示', body: data.outputContent
          ? '输出预览已截断，可加载完整内容' : '输出预览已截断，完整内容未保留' }] : []),
        ...(data.toolName === "bash" && data.status !== "inProgress" ? [{ title: "退出码", body: Number.isInteger(data.exitCode) ? String(data.exitCode) : "未知" }] : []),
        ...(["created", "unchanged"].includes(data.fileChangeKind)
          ? [{ title: "代码变更", body: data.fileChangeKind === "created" ? "新建文件" : "文件内容未变化" }] : []),
        ...(data.diffUnavailable ? [{ title: "提示", body: "文件已写入，无法提供可靠差异" }] : []),
        ...(data.fileChanged ? [{ title: "代码变更", body: data.diff || "文件已写入，可在工作区查看",
          format: data.diff && data.diffFormat === "unified" ? "diff" : "text" }] : []),
        ...(data.diffContent ? [{ title: "历史补丁", body: "按需加载历史补丁", agentContent: data.diffContent }] : []),
        ...(data.fileChanged && data.diffTruncated ? [{ title: "提示", body: "差异预览已截断" }] : []),
      ] };
  }
  if (payload.eventType === "pi-agent/retryStatus") return { ...common, id: `pi-retry-${data.turnId}`, label: "请求重试",
    text: data.status === "running" ? "正在重试请求" : data.status === "completed" ? "重试成功" : data.status === "cancelled" ? "重试已取消" : "重试失败",
    tone: data.status === "failed" ? "danger" : "muted" };
  return null;
}

export function interruptPiView(view, status) {
  const terminal = structuredEventFields({ status: status === 'cancelled' ? 'cancelled' : status === 'interrupted' ? 'interrupted' : 'failed' });
  const terminalFields = { eventStatus: terminal.eventStatus, eventLevel: terminal.eventLevel };
  if (view.piEventType === 'pi-agent/toolSnapshot' && view.piStatus === 'inProgress') {
    return { ...view, ...terminalFields, piStatus: 'cancelled', text: view.text.replace(/^执行中/, '已取消') };
  }
  if (view.piEventType === 'pi-agent/inputStatus' && view.piStatus === 'queued') {
    return { ...view, eventStatus: 'cancelled', eventLevel: 'warning', piStatus: 'cancelled', text: '输入未处理，已取消' };
  }
  if (view.piEventType === 'pi-agent/retryStatus' && view.piStatus === 'running') {
    return { ...view, ...terminalFields, piStatus: status === 'cancelled' ? 'cancelled' : 'failed',
      text: status === 'cancelled' ? '重试已取消' : '重试失败' };
  }
  if (view.piEventType === 'reasoning' && !view.reasoningComplete) {
    return { ...view, ...terminalFields, reasoningComplete: true, text: status === 'cancelled' ? '思考已中断' : '思考未完成' };
  }
  return null;
}

export function isPendingPiView(view) {
  return (view.piEventType === 'reasoning' && !view.reasoningComplete)
    || ['inProgress', 'queued', 'running'].includes(view.piStatus);
}
