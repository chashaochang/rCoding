import { createAgentIcon, labelAgentIcon } from "./console-agent-icons.js?v=agent-card-icons-20261102";

// 父轮次与原生发起调用共同定位；子线程 turnId、更新时间都不能替代发起位置。
function launchKey(turnId, callId) {
  return turnId && callId ? JSON.stringify([String(turnId), String(callId)]) : "";
}
export function groupAgentRelationships(agents = [], limit = 20) {
  const groups = new Map();
  for (const agent of agents.slice(0, Math.min(limit, 200))) {
    // 旧记录仅能证明所属轮次时使用独立分组，不冒充任何工具的发起调用。
    const key = agent.parentTurnId || "";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(agent);
  }
  return groups;
}

export function sortAgentRelationships(agents) {
  // 只排展示副本：状态分组优先；同一真实更新时间或双方均无有效时间时，聚合输入尾部优先。
  // 不借用工具时间、创建时间或当前时间，避免旧快照刷新制造“最近活动”。
  return agents.map((agent, index) => ({
    agent, index,
    rank: ["running", "waitingApproval", "pending"].includes(agent.status) ? 0 : agent.status === "completed" ? 2 : 1,
    time: typeof agent.updatedAt === "string" ? Date.parse(agent.updatedAt) : NaN,
  })).sort((left, right) => left.rank - right.rank
    // 缺失/非法时间统一放同状态组尾，不能逐对回退索引，否则三项比较可能成环。
    || Number(Number.isFinite(right.time)) - Number(Number.isFinite(left.time))
    || (Number.isFinite(left.time) && Number.isFinite(right.time) ? right.time - left.time : 0)
    || right.index - left.index).map(({ agent }) => agent);
}

export function agentRelationshipText(agent) {
  const title = agent.task || agent.summary || agent.name || "Agent";
  const detail = agent.status === "failed" ? agent.error || agent.result || agent.activitySummary
    : agent.status === "completed" ? agent.result || agent.activitySummary || agent.summary
      : agent.activitySummary || agent.summary;
  return { title, detail: detail && detail !== title ? detail : "" };
}

export function createAgentRelationships({ document, list, t, avatar, statusIcon, statusLabel, formatDateTime, stopController, openDetail }) {
  const make = (tag, className, text = "") => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const button = (className, text, action) => {
    const node = make("button", className, text);
    node.type = "button";
    node.addEventListener("click", action);
    return node;
  };
  const iconButton = (kind, label, action) => {
    const node = button("agent-relationship-icon-button", "", action);
    node.append(createAgentIcon(document, kind));
    if (kind === "stop" || kind === "stopAll") node.setAttribute("data-agent-stop", "true");
    labelAgentIcon(node, t(label));
    return node;
  };
  const panels = new Map();
  let sessionId = "";
  let latest = null;
  let unplaced = [];
  let currentAgents = [];

  function createPanel(key) {
    const root = make("section", "agent-relationship");
    root.setAttribute("aria-label", t("Agent 任务关系"));
    const header = make("header", "agent-relationship-header");
    const body = make("div", "agent-relationship-body");
    const toggle = button("agent-relationship-toggle", "", () => {
      body.hidden = !body.hidden;
      toggle.setAttribute("aria-expanded", String(!body.hidden));
    });
    toggle.setAttribute("aria-expanded", "true");
    const heading = make("span", "agent-relationship-heading");
    const counts = make("span", "agent-relationship-counts");
    toggle.append(heading, counts);
    const stopAll = iconButton("stopAll", "停止全部子 Agent", () => {
      void stopController().stop(panel.agents.map((agent) => agent.threadId));
    });
    const parent = make("div", "agent-relationship-parent");
    parent.append(avatar({ id: sessionId, name: "Agent" }), make("strong", "", t("主 Agent")),
      make("span", "", t("委派任务")));
    const tasks = make("div", "agent-relationship-tasks");
    const active = make("div", "agent-relationship-active");
    const done = make("details", "agent-relationship-done");
    const doneLabel = make("summary", "");
    const doneBody = make("div", "agent-relationship-done-body");
    done.append(doneLabel, doneBody);
    tasks.append(active, done);
    body.append(parent, tasks);
    header.append(toggle, stopAll);
    root.append(header, body);
    const panel = { key, root, toggle, heading, counts, body, stopAll, active, done, doneLabel, doneBody, cards: new Map(), agents: [] };
    return panel;
  }

  function createCard(agent) {
    const root = make("article", "agent-relationship-card");
    const heading = make("div", "agent-relationship-card-heading");
    const identity = make("div", "agent-relationship-identity");
    const title = make("strong", "agent-relationship-title");
    const role = make("span", "agent-relationship-role");
    identity.append(title, role);
    const status = make("span", "agent-relationship-status");
    status.setAttribute("role", "img");
    heading.append(avatar(agent), identity, status);
    const detail = make("p", "agent-relationship-progress");
    const actions = make("div", "agent-relationship-actions");
    const view = iconButton("activity", "查看流水", () => openDetail(card.agent));
    const stop = iconButton("stop", "停止", () => void stopController().stop([card.agent.threadId]));
    actions.append(view, stop);
    const metrics = make("div", "agent-relationship-metrics");
    const calls = make("span", "agent-relationship-tool-count");
    calls.title = t("本次运行的工具调用次数");
    const executed = make("time", "agent-relationship-executed");
    executed.title = t("最近一次工具调用的记录时间");
    metrics.append(calls, executed);
    root.append(heading, detail, metrics, actions);
    const card = { root, title, role, status, detail, metrics, calls, executed, view, stop, agent };
    return card;
  }

  function updateToolMetrics(card, agent) {
    // 缺少统计不是零；只用工具专用时间，正文、快照刷新不会改变它。
    const hasCount = Number.isSafeInteger(agent.toolCallCount) && agent.toolCallCount >= 0;
    card.calls.hidden = !hasCount;
    card.calls.textContent = hasCount ? `${t("工具调用")} ${agent.toolCallCount}` : "";
    const toolTime = typeof agent.lastToolActivityAt === "string" ? Date.parse(agent.lastToolActivityAt) : NaN;
    const hasTime = Number.isFinite(toolTime);
    card.executed.hidden = !hasTime;
    const isoTime = hasTime ? new Date(toolTime).toISOString() : "";
    card.executed.setAttribute("datetime", isoTime);
    card.executed.textContent = hasTime ? `${t("最近工具调用")} ${formatDateTime(isoTime)}` : "";
    card.metrics.hidden = !hasCount && !hasTime;
  }

  function sync(id, agents = [], { history = false } = {}) {
    if (id !== sessionId) {
      for (const panel of panels.values()) panel.root.remove();
      panels.clear();
      sessionId = id;
    }
    latest = null;
    const limit = history ? 200 : 20;
    currentAgents = agents.slice(0, limit);
    const groups = groupAgentRelationships(currentAgents, limit);
    const anchors = new Map();
    const firstRows = new Map();
    const calls = new Set(currentAgents.map((a) => launchKey(a.parentTurnId, a.originToolCallId)).filter(Boolean));
    unplaced = [];
    for (const row of list.children) {
      const view = row.rcodingMessageView;
      if (!view) continue;
      if (view.agentLaunch) {
        const key = launchKey(view.turnId, view.callId);
        if (calls.has(key) && !anchors.has(view.turnId)) anchors.set(view.turnId, row);
      }
      // 历史兼容卡固定在该轮首个已加载行；新增流水不改变位置，整轮离窗则移除。
      if (view.turnId) {
        if (!firstRows.has(view.turnId)) firstRows.set(view.turnId, row);
      }
    }
    for (const [key, panel] of panels) {
      if (!groups.has(key)) { panel.root.remove(); panels.delete(key); }
    }
    for (const [key, items] of groups) {
      const target = anchors.get(key) || (items.some((a) => !a.originToolCallId) && firstRows.get(key));
      if (!target) {
        panels.get(key)?.root.remove();
        unplaced.push(...items);
        continue;
      }
      let panel = panels.get(key);
      if (!panel) { panel = createPanel(key); panels.set(key, panel); }
      panel.agents = items;
      const completed = items.filter((agent) => agent.status === "completed").length;
      const failed = items.filter((agent) => agent.status === "failed").length;
      const activeCount = items.filter((agent) => ["running", "waitingApproval", "pending"].includes(agent.status)).length;
      panel.heading.textContent = `${t(items[0].originToolCallId ? "Agent 任务" : "本轮 Agent 任务")} · ${items.length}`;
      panel.counts.textContent = `${t("进行中")} ${activeCount} · ${t("已完成")} ${completed}${failed ? ` · ${t("失败")} ${failed}` : ""}`;
      panel.stopAll.hidden = !items.some((agent) => stopController().status(agent.threadId) === "ready");
      panel.done.hidden = completed === 0;
      panel.doneLabel.textContent = `${t("已完成")} · ${completed}`;
      const retained = new Set();
      const positions = new Map([[panel.active, 0], [panel.doneBody, 0]]);
      for (const agent of sortAgentRelationships(items)) {
        const cardKey = agent.id;
        retained.add(cardKey);
        let card = panel.cards.get(cardKey);
        if (!card) { card = createCard(agent); panel.cards.set(cardKey, card); }
        card.agent = agent;
        const text = agentRelationshipText(agent);
        card.title.textContent = text.title;
        card.role.textContent = [...new Set([agent.name, agent.role].filter((value) => value && value !== text.title))].join(" · ");
        card.role.hidden = !card.role.textContent;
        card.detail.textContent = text.detail;
        card.detail.hidden = !text.detail;
        updateToolMetrics(card, agent);
        labelAgentIcon(card.status, statusLabel(agent.status));
        // 仅状态变化时更新图案，实时进度刷新不重启动画、不替换按钮焦点。
        if (card.renderedStatus !== agent.status) {
          const icon = agent.status === "completed" ? createAgentIcon(document, "completed")
            : statusIcon(agent.status === "waitingApproval" ? "waiting-approval" : agent.status, agent.id);
          card.status.replaceChildren(...(icon ? [icon] : []));
          card.status.className = `agent-relationship-status ${agent.status}`;
          card.renderedStatus = agent.status;
        }
        card.view.disabled = !agent.threadId;
        const stopStatus = ["running", "waitingApproval"].includes(agent.status) ? stopController().status(agent.threadId) : null;
        card.stop.hidden = !stopStatus;
        card.stop.disabled = stopStatus === "pending";
        labelAgentIcon(card.stop, t(stopStatus === "pending" ? "正在停止" : "停止"));
        card.stop.setAttribute("aria-busy", String(stopStatus === "pending"));
        const target = agent.status === "completed" ? panel.doneBody : panel.active;
        // 原位更新文本和按钮；顺序未变时不搬动 DOM，保留键盘焦点和展开状态。
        // 跨组迁移会让旧 nextSibling 失效；按目标组当前索引定位，避免引用已移走的节点。
        const position = positions.get(target);
        const next = target.children[position] || null;
        if (card.root !== next) target.insertBefore(card.root, next);
        positions.set(target, position + 1);
      }
      for (const [key, card] of panel.cards) {
        if (!retained.has(key)) { card.root.remove(); panel.cards.delete(key); }
      }
      if (panel.root.parentElement !== target) target.append(panel.root);
      latest = activeCount ? panel : latest || panel;
    }
  }

  function locate(agentId) {
    const selected = currentAgents.find((agent) => agent.id === agentId);
    const panel = selected ? [...panels.values()].find((item) => item.root.parentElement && item.agents.some((agent) => agent.id === agentId)) : latest;
    const detached = selected && !panel ? selected : !selected && (unplaced.find((agent) => ["running", "waitingApproval", "pending"].includes(agent.status)) || (!panel && unplaced[0]));
    if (detached) { openDetail(detached); return true; }
    if (!panel) return false;
    panel.body.hidden = false;
    panel.toggle.setAttribute("aria-expanded", "true");
    if (selected?.status === "completed") panel.done.open = true;
    const target = selected ? panel.cards.get(selected.id)?.root || panel.root : panel.root;
    target.scrollIntoView({ block: "center", behavior: "instant" });
    panel.toggle.focus({ preventScroll: true });
    return true;
  }
  // 摘要目录复用节点，进度刷新不丢键盘焦点；不复制长结果或增加逐项请求。
  function navigation(container) {
    if (container.rcodingAgentNavigation?.sessionId !== sessionId) {
      container.replaceChildren();
      container.rcodingAgentNavigation = { sessionId, entries: new Map() };
    }
    const entries = container.rcodingAgentNavigation.entries;
    const retained = new Set();
    for (const [index, agent] of sortAgentRelationships(currentAgents).entries()) {
      retained.add(agent.id);
      let item = entries.get(agent.id);
      if (!item) {
        const root = button("agent-relationship-history-entry", "", () => locate(agent.id));
        const picture = make("span", "agent-relationship-navigation-avatar");
        const status = make("span", "agent-relationship-navigation-status");
        status.setAttribute("aria-hidden", "true");
        root.append(picture, status);
        item = { root, picture, status };
        entries.set(agent.id, item);
      }
      const text = agentRelationshipText(agent);
      const avatarKey = JSON.stringify([agent.id, agent.name]);
      if (item.avatarKey !== avatarKey) {
        item.picture.replaceChildren(avatar(agent));
        item.avatarKey = avatarKey;
      }
      item.status.textContent = ({ completed: "✓", failed: "!", interrupted: "Ⅱ", waitingApproval: "?", pending: "·" })[agent.status] || "•";
      item.status.setAttribute("data-status", agent.status);
      item.root.title = `${text.title} · ${statusLabel(agent.status)}`;
      item.root.setAttribute("aria-label", item.root.title);
      item.root.disabled = !agent.threadId && unplaced.some((value) => value.id === agent.id);
      const next = container.children[index] || null;
      if (item.root !== next) container.insertBefore(item.root, next);
    }
    for (const [id, item] of entries) {
      if (!retained.has(id)) { item.root.remove(); entries.delete(id); }
    }
    return unplaced.length;
  }
  return { sync, locate, navigation };
}
