function normalizedTabViews(views) {
  const seen = new Set();
  return (Array.isArray(views) ? views : []).filter((view) => {
    const id = typeof view?.id === "string" ? view.id.trim() : "";
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

function tabNodeKey(node) {
  return String(node?.dataset?.sessionTabKey || "").trim();
}

function setTabNodeKey(node, id) {
  if (node?.dataset) {
    node.dataset.sessionTabKey = id;
    return;
  }
  node?.setAttribute?.("data-session-tab-key", id);
}

function removeNode(container, node) {
  if (typeof node?.remove === "function") {
    node.remove();
    return;
  }
  container?.removeChild?.(node);
}

export function reconcileSessionTabStrip({ container, views, createNode, updateNode }) {
  if (!container || typeof createNode !== "function" || typeof updateNode !== "function") {
    return [];
  }
  const nextViews = normalizedTabViews(views);
  const nextIds = new Set(nextViews.map((view) => view.id.trim()));
  const nodesById = new Map();

  for (const node of Array.from(container.children || [])) {
    const id = tabNodeKey(node);
    if (!id || !nextIds.has(id) || nodesById.has(id)) {
      removeNode(container, node);
      continue;
    }
    nodesById.set(id, node);
  }

  const orderedNodes = [];
  nextViews.forEach((view, index) => {
    const id = view.id.trim();
    const node = nodesById.get(id) || createNode(view);
    setTabNodeKey(node, id);
    updateNode(node, view);

    // insertBefore 会移动既有节点，因此同一会话不会因状态刷新而失去按压和焦点状态。
    const reference = container.children?.[index] || null;
    if (reference !== node) {
      container.insertBefore(node, reference);
    }
    orderedNodes.push(node);
  });

  return orderedNodes;
}

export function createSessionTabRenderScheduler({
  requestFrame,
  cancelFrame,
  readViews,
  render,
}) {
  let pendingFrame = null;

  const renderLatest = () => {
    pendingFrame = null;
    render(readViews());
  };

  return {
    schedule() {
      if (pendingFrame !== null) return;
      pendingFrame = requestFrame(renderLatest);
    },
    renderNow() {
      if (pendingFrame !== null) {
        cancelFrame?.(pendingFrame);
        pendingFrame = null;
      }
      render(readViews());
    },
    cancel() {
      if (pendingFrame === null) return;
      cancelFrame?.(pendingFrame);
      pendingFrame = null;
    },
  };
}
