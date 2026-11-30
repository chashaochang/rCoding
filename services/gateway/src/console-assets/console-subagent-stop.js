export function createConsoleSubagentStopController({ requestJson, confirmAction, notify, render, t }) {
  let sessionId = "";
  let targets = [];
  let generation = 0;
  let sessionGeneration = 0;
  let timer;
  let signature = "";
  let fetching = false;
  const pending = new Set();
  const endpoint = (id) => `/sessions/${encodeURIComponent(id)}/subagents/stop`;
  async function request(id, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try { return await requestJson(endpoint(id), { ...options, signal: controller.signal }); }
    finally { clearTimeout(timeout); }
  }

  async function refresh() {
    if (!sessionId || fetching) return;
    const id = sessionId;
    const version = generation;
    fetching = true;
    try {
      const payload = await request(id);
      if (version === generation) targets = payload.targets || [];
    } catch {
      if (version === generation) targets = [];
    } finally {
      if (version === generation) {
        fetching = false;
        clearTimeout(timer);
        timer = setTimeout(refresh, 3000);
        render();
      }
    }
  }

  function sync(id, agents) {
    const nextSignature = agents.filter((agent) => ["running", "waitingApproval"].includes(agent.status))
      .map((agent) => agent.threadId).sort().join("|");
    const nextId = nextSignature ? id : "";
    if (nextId === sessionId && nextSignature === signature) return;
    const changedSession = nextId !== sessionId;
    generation++;
    sessionId = nextId;
    signature = nextSignature;
    fetching = false;
    clearTimeout(timer);
    if (changedSession) { sessionGeneration++; targets = []; pending.clear(); }
    else targets = targets.filter((target) => agents.some((agent) => agent.threadId === target.threadId
      && ["running", "waitingApproval"].includes(agent.status)));
    void refresh();
  }

  function status(threadId) {
    const target = targets.find((target) => target.threadId === threadId);
    if (!target) return null;
    return pending.has(threadId) || ["pending", "requested"].includes(target.stopStatus) ? "pending" : "ready";
  }

  async function stop(threadIds) {
    const id = sessionId;
    const version = sessionGeneration;
    // 点击时冻结目标；确认框打开期间新出现的 Agent 不加入停止集合。
    const ids = [...new Set(threadIds)].filter((threadId) => status(threadId) === "ready").slice(0, 20);
    if (!id || !ids.length) return;
    ids.forEach((threadId) => pending.add(threadId));
    render();
    try {
      const accepted = await confirmAction({ title: t(ids.length === 1 ? "停止此 Agent？" : "停止全部子 Agent？"),
        message: t("只停止所选子 Agent，主会话将继续运行。"), confirmLabel: t("停止"), tone: "danger" });
      // 会话切换后不发送；任务列表变化由服务端逐项核验，不能扩大集合。
      if (!accepted || sessionGeneration !== version) return;
      const payload = await request(id, { method: "POST", body: JSON.stringify({ threadIds: ids }) });
      if (sessionGeneration !== version) return;
      const results = payload.results || [];
      const failed = results.filter((result) => !["requested", "pending"].includes(result.status));
      notify(failed.length ? t("部分 Agent 未能停止，请检查状态后重试。") : t("停止请求已发送，正在等待确认。"));
      for (const result of results) {
        const target = targets.find((item) => item.threadId === result.threadId);
        if (target) target.stopStatus = result.status;
      }
    } catch {
      if (sessionGeneration === version) notify(t("停止请求未能确认，请刷新状态后重试。"));
    } finally {
      if (sessionGeneration === version) {
        ids.forEach((threadId) => pending.delete(threadId));
        render();
        void refresh();
      }
    }
  }
  return { sync, status, stop, readyIds: () => targets.filter((target) => status(target.threadId) === "ready").map((target) => target.threadId) };
}
