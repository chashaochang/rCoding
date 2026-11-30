function count(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export const sessionFactTitles = Object.freeze({ details: "会话信息", usage: "会话用量", pending: "待处理" });

export function cockpitContextUsage(usage) {
  const usedTokens = count(usage?.lastEventTokens);
  const windowTokens = count(usage?.modelContextWindow);
  return usedTokens && windowTokens
    ? { usedTokens, windowTokens, percentage: Math.min(100, Math.round(100 * usedTokens / windowTokens)) } : null;
}

export function hasSessionUsage(usage) {
  return Boolean(count(usage?.totalTokens) || count(usage?.totalInputTokens) || count(usage?.totalOutputTokens)
    || cockpitContextUsage(usage));
}

export function tokenSegments(usage) {
  const input = count(usage?.totalInputTokens), output = count(usage?.totalOutputTokens);
  // 缓存和推理是输入、输出的子集，只展示互不重复的读数。
  const cached = Math.min(input, count(usage?.totalCachedInputTokens));
  const reasoning = Math.min(output, count(usage?.totalReasoningOutputTokens));
  return [
    { label: "未缓存输入", value: input - cached }, { label: "缓存输入", value: cached },
    { label: "回复输出", value: output - reasoning }, { label: "推理输出", value: reasoning },
  ];
}

export function createSessionCockpitController({ document, elements, copyWorkspace, createCopyIcon, workspaceTail, t, formatDateTime, formatTokenCount }) {
  let previous = [];
  function row(target, label, value, kind = "") {
    const group = document.createElement("div"), name = document.createElement("dt"), item = document.createElement("dd");
    name.textContent = t(label);
    if (typeof value === "string") item.textContent = value;
    else item.append(value);
    if (kind) group.className = kind;
    group.append(name, item);
    target.append(group);
    return item;
  }
  return {
    render(panel, session, turns, usage) {
      if (!session || (panel !== "usage" && panel !== "details")) {
        previous = [];
        return;
      }
      const key = [panel, session.id, t(sessionFactTitles[panel]), ...(panel === "usage"
        ? [usage?.totalTokens, usage?.totalInputTokens, usage?.totalOutputTokens, usage?.totalCachedInputTokens,
          usage?.totalReasoningOutputTokens, usage?.lastEventTokens, usage?.modelContextWindow]
        : [session.workspacePath, session.workspaceName, session.sessionType, session.createdAt, turns])];
      if (key.length === previous.length && key.every((value, i) => value === previous[i])) return;
      const changedView = previous[0] !== panel || previous[1] !== session.id;
      previous = key;
      const target = panel === "usage" ? elements.usage : elements.info;
      target.replaceChildren();
      // 会话共用一个浮窗。换项目要从首行读起，同一会话的后台更新不改滚动位置。
      if (changedView) target.parentElement.scrollTop = 0;
      if (panel === "details") {
        if (session.workspacePath && session.sessionType !== "assistant") {
          const path = document.createElement("button");
          path.type = "button"; path.className = "session-drawer-project"; path.textContent = session.workspacePath;
          path.append(createCopyIcon());
          path.title = t("复制完整工作区路径");
          path.setAttribute("aria-label", `${path.title}: ${session.workspacePath}`);
          const title = document.createElement("strong");
          title.textContent = session.workspaceName || workspaceTail(session.workspacePath);
          const field = row(target, "当前项目", title, "session-fact-project");
          field.append(path);
          const status = document.createElement("span");
          status.setAttribute("role", "status");
          field.previousElementSibling.append(status);
          path.addEventListener("click", async () => {
            if (await copyWorkspace(session.workspacePath, path)) status.textContent = t("已复制");
          });
          path.addEventListener("blur", () => { status.textContent = ""; });
        } else {
          row(target, "当前项目", t("未关联项目"));
          row(target, "会话类型", t(session.sessionType === "assistant" ? "日常助手" : "研发"));
        }
        if (session.createdAt) row(target, "创建时间", formatDateTime(session.createdAt));
        if (count(turns)) row(target, "轮次", String(turns));
        return;
      }
      if (!hasSessionUsage(usage)) {
        const empty = document.createElement("p");
        empty.textContent = t("暂无用量记录");
        target.append(empty);
        return;
      }
      const context = cockpitContextUsage(usage);
      if (context) {
        row(target, "上下文", `${formatTokenCount(context.usedTokens)} / ${formatTokenCount(context.windowTokens)}`);
        const meter = document.createElement("progress");
        meter.max = 100; meter.value = context.percentage;
        meter.setAttribute("aria-label", t("上下文"));
        target.lastElementChild.append(meter);
      }
      if (count(usage?.totalTokens)) row(target, "Token 总量", formatTokenCount(usage.totalTokens), "session-fact-total");
      for (const segment of tokenSegments(usage)) {
        if (segment.value) row(target, segment.label, formatTokenCount(segment.value));
      }
    },
  };
}
