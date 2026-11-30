// Console 按结构化类型与终态配色；正文中的 error/warning 不参与判定。
function commandKind(command) {
  let text = typeof command === "string" ? command.trim() : "";
  if (text.length > 4096) return "command";
  const wrapped = /^(?:\/bin\/)?(?:bash|sh) -lc (['"])([\s\S]*)\1$/.exec(text);
  if (wrapped) text = wrapped[2].trim();
  if (/^git(?:\s|$)/.test(text)) return "git";
  if (/^(?:curl|wget)(?:\s|$)/.test(text)) return "shell";
  return "command";
}

function expectedNonzeroExit(view, exitCode) {
  if (exitCode !== 1 || view.toolType !== "shell") return false;
  const command = typeof view.command === "string" ? view.command.trim() : "";
  // 仅接受简单搜索/差异命令的“未匹配/有差异”；组合命令不能据首词降级。
  if (!command || command.length > 4096 || /[;&|<>`$\n\r]/.test(command)) return false;
  return /^(?:rg|grep|diff)(?:\s|$)/.test(command)
    || /^git\s+diff\s/.test(command) && /(?:^|\s)--(?:exit-code|quiet)(?:\s|$)/.test(command);
}

export function sessionEventStatus(view) {
  // 兼容映射的 unknown 不能遮住会话、压缩等专用终态。
  const status = [view.eventStatus, view.sessionStatus, view.claudeToolStatus,
    view.piStatus, view.compactionStatus].find((value) => value && value !== "unknown");
  const exitCode = Number.isInteger(view.exitCode) ? view.exitCode : null;
  if (view.kind === "error" || view.eventLevel === "error") return { tone: "error", exitCode };
  if (["cancelled", "canceled", "interrupted"].includes(status)) return { tone: "warning", exitCode };
  if (exitCode !== null && exitCode !== 0) {
    return { tone: expectedNonzeroExit(view, exitCode) ? "warning" : "error", exitCode };
  }
  if (status === "failed") return { tone: "error", exitCode };
  if (view.eventLevel === "warning") return { tone: "warning", exitCode };
  return null;
}

export function sessionEventTone(view, category) {
  const status = sessionEventStatus(view);
  if (status) return status.tone;
  if (view.kind === "error" || (category === "error" && view.tone === "danger")) return "error";
  if (category === "approval") return "approval";
  if (view.eventType === "reasoning") return "reasoning";
  switch (view.toolType) {
    case "shell": return commandKind(view.command);
    case "read":
    case "write":
    case "edit":
    case "file-change": return "file";
    case "search": return "search";
    case "fetch": return "shell";
    case "subagent": return "subagent";
    case "hook": return "command";
  }
  // 旧数据保留既有类型回退；未知工具名不当作状态或文件类型。
  if (view.eventType === "tool-call") return "command";
  if (view.label === "Git") return "git";
  if (view.label === "Curl") return "shell";
  if (category === "file") return "file";
  if (category === "command") return "command";
  return "event";
}
