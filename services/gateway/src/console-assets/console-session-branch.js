export const SESSION_BRANCH_REQUEST_LIMIT = 16;
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);
const TURN_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function canBranchConsoleSession(session, capabilities) {
  return Boolean(session?.id && !session.handoffPending && ((session.provider === "codex" && capabilities?.actions?.fork)
    || (session.sessionType !== "assistant" && ["codex", "claude-code"].includes(session.provider) && capabilities?.actions?.handoff)));
}

export function consoleBranchSource(session) {
  const id = String(session?.forkedFromSessionId || "").trim();
  // 旧的配置重建也有 forkedFromSessionId；只有截止轮次证明它继承了聊天历史。
  if (!id || id === session.id || !session.forkedFromTurnId) return null;
  return { id, title: String(session.forkedFromTitle || ""), sharedWorkspace: session.sessionType !== "assistant" };
}

export function consoleBranchMessageTargets(events, views, session) {
  const completed = new Set();
  if (session?.lastCompletedTurnId) completed.add(session.lastCompletedTurnId);
  let currentTurn = "";
  for (const entry of events || []) {
    const message = entry?.message || entry;
    if (!message || (message.sessionId && message.sessionId !== session?.id)) continue;
    if (message.type === "session-finished" && session?.provider === "claude-code") {
      if (currentTurn && message.payload?.status === "completed") completed.add(currentTurn);
      currentTurn = "";
    }
    if (message.type !== "session-output") continue;
    const payload = message.payload || {};
    const json = payload.jsonPayload || {};
    if (json.agentId || json.agentThreadId || json.parent_tool_use_id) continue;
    const turnId = json.turnId || json.turn?.id || payload.turnId;
    if (turnId) currentTurn = turnId;
    // 普通历史投影会移除 turn 对象，只在同一主会话有明确前序轮次时补回坐标。
    if (payload.eventType === "turn/completed" && currentTurn) completed.add(currentTurn);
  }
  const lastUnphased = new Map();
  for (const view of views || []) {
    if (view?.kind === "assistant" && !view.assistantPhase && !view.streaming && !view.agentId && !view.agentThreadId
      && (!view.sessionId || view.sessionId === session?.id)) lastUnphased.set(view.turnId, view.id);
  }
  const targets = new Set();
  for (const view of views || []) {
    const turnId = view?.turnId;
    if (view?.kind !== "assistant" || view.streaming || !TURN_ID.test(turnId || "")
      || (view.sessionId && view.sessionId !== session?.id) || view.agentId || view.agentThreadId) continue;
    const active = TERMINAL_STATUSES.has(session?.status) ? "" : session?.activeTurnId;
    if (active === turnId) continue;
    const finalAnswer = view.assistantPhase === "final_answer";
    const legacyFinal = !view.assistantPhase && completed.has(turnId) && lastUnphased.get(turnId) === view.id;
    const ended = completed.has(turnId) || (active && active !== turnId) || TERMINAL_STATUSES.has(session?.status);
    if ((finalAnswer || legacyFinal) && ended) targets.add(view.id);
  }
  return targets;
}

const BRANCH_ERRORS = {
  session_not_found: "原聊天已删除或不可用。",
  branch_unavailable: "此会话暂不支持分支，请检查原 Provider 是否可用。",
  branch_no_completed_turn: "请等第一轮回复完成后再分支。",
  branch_turn_running: "这轮回复尚未完成，请选择之前的回复。",
  branch_history_unavailable: "这段历史缺少完整轮次记录，暂时无法分支，请刷新后重试。",
  branch_history_too_large: "会话历史过大，暂时无法创建分支。",
  branch_files_too_large: "会话文件超过分支容量，请整理后重试。",
  branch_file_link: "会话文件含外部链接，暂时无法完整分支。",
  branch_busy: "正在创建其他分支，请稍后重试。",
  branch_request_conflict: "这次分支的历史位置已改变，请重新发起。",
  invalid_branch_request: "分支位置无效，请刷新后重试。",
  handoff_target_unavailable: "所选 Provider 或模型不可用，请重新选择。",
  handoff_unavailable: "此聊天不支持交给所选 Provider。",
  handoff_summary_unavailable: "原 Provider 未能整理上下文。可以把截至这条回复的对话摘录交给所选模型。",
};

function branchError(error) {
  if (error?.name === "AbortError") return "创建分支超时，请重试。";
  if (error?.status === 401) return "登录已失效，请重新登录。";
  if (error?.status === 404 && error?.code !== "session_not_found") return "当前 Gateway 不支持分支到新聊天，请升级后重试。";
  return BRANCH_ERRORS[error?.code] || "未能创建分支，请重试。";
}

function newRequestId() {
  return globalThis.crypto?.randomUUID?.()
    || `branch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function createConsoleSessionBranchController({
  requestJson, getConnectionKey, getNavigationKey, getCapabilities,
  getTargets = () => [], pickTarget,
  onCreated = () => false, onOpenSession = () => false, onChange = () => {},
  createRequestId = newRequestId, timeoutMs = 180_000, sourceTimeoutMs = 15_000,
}) {
  const retries = new Map();
  let epoch = 0;
  let identity = getConnectionKey();
  let pending = null;
  let sourcePending = null;
  let picking = null;
  let feedback = { status: "idle" };
  let sourceFeedback = {};

  function reset() {
    epoch += 1;
    pending?.abort.abort();
    picking?.abort();
    picking = null;
    sourcePending?.abort.abort();
    pending = null;
    sourcePending = null;
    retries.clear();
    feedback = { status: "idle" };
    sourceFeedback = {};
    identity = getConnectionKey();
    onChange();
  }

  function context() {
    if (identity !== getConnectionKey()) reset();
    return { identity, epoch, navigation: getNavigationKey() };
  }
  const isCurrent = (saved) => saved.epoch === epoch && saved.identity === getConnectionKey();
  const canNavigate = (saved) => isCurrent(saved) && saved.navigation === getNavigationKey();

  async function timedRequest(path, options, abort, duration) {
    let timer;
    let onAbort;
    const stopped = new Promise((_, reject) => {
      onAbort = () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      abort.signal.addEventListener("abort", onAbort, { once: true });
      timer = setTimeout(() => abort.abort(), duration);
    });
    try {
      return await Promise.race([requestJson(path, { ...options, signal: abort.signal }), stopped]);
    } finally {
      clearTimeout(timer);
      abort.signal.removeEventListener("abort", onAbort);
    }
  }

  async function choose(session, lastTurnId = "") {
    const saved = context(), caps = getCapabilities(session);
    if (picking || pending || !canBranchConsoleSession(session, caps)) return null;
    if (!caps.actions.handoff || session.sessionType === "assistant") return branch(session, lastTurnId);
    const native = session.provider === "codex" && caps.actions.fork === true;
    const targets = getTargets(session).filter(p => p.enabled !== false && p.providerConfigId &&
      p.providerConfigId !== session.providerConfigId && p.capabilities?.actions?.handoff === true && p.models?.length);
    if (!targets.length && native) return branch(session, lastTurnId);
    if (!targets.length) {
      feedback = { status: "error", session, lastTurnId, reselect: true, error: "没有可接手的 Provider，请先配置并启用模型。" };
      onChange(); return null;
    }
    const abort = picking = new AbortController();
    try {
      const choice = await pickTarget({ native, targets, signal: abort.signal });
      if (!choice || !canNavigate(saved) || abort.signal.aborted) return null;
      if (!choice.targetProviderConfigId) return native ? branch(session, lastTurnId) : null;
      if (!targets.some(p => p.providerConfigId === choice.targetProviderConfigId && p.models.some(m => m.id === choice.model))) return null;
      return branch(session, lastTurnId || session.lastCompletedTurnId || "", choice);
    } finally { if (picking === abort) picking = null; }
  }

  function branch(session, lastTurnId = "", target = null, useExcerpt = false) {
    const saved = context();
    const key = JSON.stringify([session?.id, lastTurnId, target?.targetProviderConfigId, target?.model, useExcerpt]);
    if (pending) return pending.key === key ? pending.promise : Promise.resolve(null);
    if (!canBranchConsoleSession(session, getCapabilities(session))) return Promise.resolve(null);
    let requestId = retries.get(key);
    if (!requestId) {
      if (retries.size >= SESSION_BRANCH_REQUEST_LIMIT) retries.delete(retries.keys().next().value);
      requestId = createRequestId();
      retries.set(key, requestId);
    }
    const job = { key, session, lastTurnId, requestId, abort: new AbortController(), promise: null };
    pending = job;
    feedback = { status: "creating", session, lastTurnId };
    onChange();
    job.promise = (async () => {
      try {
        const body = { requestId, ...(lastTurnId ? { lastTurnId } : {}),
          ...(target ? { targetProviderConfigId: target.targetProviderConfigId, model: target.model } : {}),
          ...(useExcerpt ? { useExcerpt: true } : {}) };
        const result = await timedRequest(`/sessions/${encodeURIComponent(session.id)}/branch`,
          { method: "POST", body: JSON.stringify(body) }, job.abort, timeoutMs);
        if (!isCurrent(saved)) return null;
        if (!result?.session?.id || result.session.id === session.id) throw new Error("Invalid branch response");
        retries.delete(key);
        feedback = { status: "created", session, created: result.session, opened: false };
        // 创建已成功，随后本地导航失败不能变成“重试创建”，否则会重复生成聊天。
        let opened = false;
        try { opened = await onCreated(result.session, { canNavigate: canNavigate(saved), sourceId: session.id }); } catch { /* 保留打开入口。 */ }
        if (isCurrent(saved)) feedback.opened = opened === true;
        return result.session;
      } catch (error) {
        if (isCurrent(saved)) {
          if (error?.code === "branch_request_conflict") retries.delete(key);
          const cutoff = error?.lastTurnId || lastTurnId;
          const offerExcerpt = Boolean(target && !useExcerpt && error?.code === "handoff_summary_unavailable" && TURN_ID.test(cutoff));
          feedback = offerExcerpt && !canNavigate(saved) ? { status: "idle" } : {
            status: "error", session, lastTurnId: offerExcerpt ? cutoff : lastTurnId, target, useExcerpt,
            offerExcerpt, saved, reselect: error?.code === "handoff_target_unavailable", error: branchError(error),
          };
        }
        return null;
      } finally {
        if (pending === job) pending = null;
        if (isCurrent(saved)) onChange();
      }
    })();
    return job.promise;
  }

  async function openCreated() {
    const saved = context();
    if (!feedback.created || pending) return;
    const current = feedback;
    let opened = false;
    try { opened = await onOpenSession(current.created, { sourceId: current.session.id }); } catch { /* 保留打开入口。 */ }
    if (isCurrent(saved) && feedback === current) {
      feedback.opened = opened === true;
      onChange();
    }
  }

  async function openSource(session) {
    const saved = context();
    const source = consoleBranchSource(session);
    if (!source || sourcePending) return;
    const job = { abort: new AbortController() };
    sourcePending = job;
    sourceFeedback = { sourceSessionId: session.id, sourceLoading: true };
    onChange();
    try {
      // 来源可能不在当前分页，或已经隐藏/删除；只在点击时读取权威快照。
      const result = await timedRequest(`/sessions/${encodeURIComponent(source.id)}`, {}, job.abort, sourceTimeoutMs);
      if (!canNavigate(saved)) return;
      if (result?.session?.id !== source.id) throw new Error("Invalid source response");
      await onOpenSession(result.session, { allowHidden: true, sourceId: session.id });
    } catch (error) {
      if (canNavigate(saved)) sourceFeedback.sourceError = error?.status === 404
        ? "原聊天已删除或不可用。" : "无法打开原聊天，请重试。";
    } finally {
      if (sourcePending === job) sourcePending = null;
      if (isCurrent(saved)) { sourceFeedback.sourceLoading = false; onChange(); }
    }
  }

  return {
    choose, branch, openSource, openCreated, reset,
    navigationChanged: () => {
      picking?.abort();
      if (feedback.offerExcerpt) { feedback = { status: "idle" }; onChange(); }
    },
    retry: () => feedback.status !== "error" || feedback.offerExcerpt ? Promise.resolve(null)
      : feedback.reselect ? choose(feedback.session, feedback.lastTurnId)
      : branch(feedback.session, feedback.lastTurnId, feedback.target, feedback.useExcerpt),
    useExcerpt: () => feedback.offerExcerpt && canNavigate(feedback.saved)
      ? branch(feedback.session, feedback.lastTurnId, feedback.target, true) : Promise.resolve(null),
    dismiss: () => { if (!pending) { feedback = { status: "idle" }; onChange(); } },
    snapshot: () => {
      if (identity !== getConnectionKey()) reset();
      return { ...feedback, ...sourceFeedback, busy: Boolean(pending), retryCount: retries.size };
    },
  };
}
