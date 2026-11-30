// 仅映射管理页读请求；写操作、会话流和已有历史骨架不接入全局蒙层。
export function loadingTargetsForRequest(path, options = {}) {
  if ((options.method || "GET").toUpperCase() !== "GET") return [];
  const route = path.split("?")[0];
  if (route === "/providers") return ["providerStrip"];
  if (route === "/console-api/usage-analytics") return ["usageCalendar", "usageProviderBreakdown"];
  if (route === "/console-api/connection") return ["gatewayConnectionQr", "connectionUrlList", "connectionStatusGrid"];
  if (route === "/console-api/relay") return ["relayAccessDetails"];
  if (route === "/console-api/server-health") return ["serverHealthGrid"];
  if (route === "/console-api/approvals") return ["approvalPendingList", "approvalRulesList"];
  if (route === "/console-api/summary") return ["diagnosticList", "workspaceList"];
  if (route === "/notification-channels") return ["gatewayChannelList"];
  if (route === "/schedules") return ["scheduleTaskList"];
  if (route === "/schedule-runs") return ["scheduleRunList"];
  if (route === "/extensions/sources" || route.startsWith("/extensions/sources/") || /^\/(?:codex|claude-code)\/extensions\//.test(route)) return ["extensionList"];
  return [];
}

export function createConsoleLoadingController({ document = globalThis.document, t = text => text, retry = () => {}, timers = globalThis } = {}) {
  const regions = new Map();
  let progress = null;
  let progressTimer = 0;
  function syncProgress() {
    const loading = [...regions.values()].some((item) => item.count > 0);
    if (!loading) {
      timers.clearTimeout(progressTimer);
      progressTimer = 0;
      if (progress) progress.hidden = true;
      return;
    }
    if (!progress) {
      progress = document.createElement("div");
      progress.className = "console-load-progress";
      progress.hidden = true;
      progress.setAttribute("aria-hidden", "true");
      document.body.append(progress);
    }
    // 多区域共用一条提示；快速请求不闪烁，不给完成后的请求补足显示时间。
    if (progress.hidden && !progressTimer) progressTimer = timers.setTimeout(() => {
      progressTimer = 0;
      progress.hidden = false;
    }, 120);
  }
  function region(id) {
    if (regions.has(id)) return regions.get(id);
    const target = document.getElementById(id);
    if (!target) return null;
    // 独立兄弟节点保留读屏状态与失败重试；加载时通过样式移出布局。
    const status = document.createElement("div");
    status.className = "console-load-state";
    status.hidden = true;
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.innerHTML = '<span class="console-load-label"></span><button type="button" class="ghost-button console-load-retry" hidden></button>';
    const label = status.querySelector(".console-load-label");
    const button = status.querySelector("button");
    button.addEventListener("click", () => retry());
    target.before(status);
    const value = { target, status, label, button, count: 0, ready: false, failed: false, timer: 0 };
    regions.set(id, value);
    return value;
  }

  function begin(ids) {
    const active = [...new Set(ids)].map(region).filter(Boolean);
    for (const item of active) {
      timers.clearTimeout(item.timer);
      if (item.count++ === 0) item.failed = false;
      item.status.hidden = false;
      item.status.classList.toggle("is-initial", !item.ready);
      item.status.classList.remove("is-error");
      item.label.textContent = t(item.ready ? "刷新中" : "正在加载…");
      item.button.hidden = true;
      item.target.setAttribute("aria-busy", "true");
    }
    syncProgress();
    let finished = false;
    return (error = false) => {
      if (finished) return;
      finished = true;
      for (const item of active) {
        if (regions.get(item.target.id) !== item) continue;
        item.failed ||= Boolean(error);
        item.count = Math.max(0, item.count - 1);
        if (item.count) continue;
        // 等业务渲染完成后更新读屏状态与错误入口，不增加最短等待时间。
        item.timer = timers.setTimeout(() => {
          item.target.removeAttribute("aria-busy");
          if (item.failed) {
            item.status.classList.add("is-error");
            item.status.classList.remove("is-initial");
            item.label.textContent = t("功能加载失败，请重试。");
            item.button.textContent = t("刷新");
            item.button.hidden = false;
          } else {
            item.ready = true;
            item.status.hidden = true;
          }
        }, 0);
      }
      syncProgress();
    };
  }

  function reset() {
    timers.clearTimeout(progressTimer);
    progressTimer = 0;
    progress?.remove();
    progress = null;
    for (const item of regions.values()) {
      timers.clearTimeout(item.timer);
      item.status.remove();
      item.target.removeAttribute("aria-busy");
    }
    regions.clear();
  }
  return { begin, reset };
}
