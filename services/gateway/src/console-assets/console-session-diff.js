export const SESSION_DIFF_PAGE_SIZE = 300;

export function createSessionDiffState() {
  return {
    file: null,
    path: "",
    mode: "unified",
    lineWrapping: false,
    ignoreWhitespace: false,
    cursor: 0,
    nextCursor: null,
    previousCursors: [],
    chunk: null,
    prefetched: null,
    loading: false,
    error: "",
  };
}

export function resetSessionDiffState(state, options = {}) {
  const preferences = {
    mode: state.mode === "split" ? "split" : "unified",
    lineWrapping: state.lineWrapping === true,
    ignoreWhitespace: state.ignoreWhitespace === true,
  };
  Object.assign(state, createSessionDiffState(), options.keepPreferences === false ? {} : preferences);
  return state;
}

export function sessionDiffUrl(sessionId, filePath, options = {}) {
  const query = new URLSearchParams({
    path: String(filePath || ""),
    cursor: String(Math.max(0, Math.trunc(Number(options.cursor) || 0))),
    limit: String(Math.min(1_000, Math.max(1, Math.trunc(Number(options.limit) || SESSION_DIFF_PAGE_SIZE)))),
  });
  if (options.ignoreWhitespace) query.set("ignoreWhitespace", "true");
  return `/sessions/${encodeURIComponent(sessionId)}/changes/diff?${query}`;
}

function setPressed(element, pressed) {
  element?.setAttribute("aria-pressed", pressed ? "true" : "false");
  element?.classList.toggle("active", pressed);
}

function setDisabled(elements, disabled) {
  for (const element of elements) {
    if (element) element.disabled = disabled;
  }
}

export function createSessionDiffController({
  elements,
  requestJson,
  loadReaderModule,
  getSession,
  getState,
  document = globalThis.document,
  t = (value) => value,
} = {}) {
  let requestGeneration = 0;
  let readerGeneration = 0;
  let requestController = null;
  let prefetchController = null;
  let reader = null;
  let readerKey = "";
  let activeState = null;

  function state() {
    return getState?.();
  }

  function destroyReader() {
    readerGeneration += 1;
    reader?.destroy?.();
    reader = null;
    readerKey = "";
    elements.reader?.replaceChildren();
  }

  function abortRequests() {
    requestGeneration += 1;
    requestController?.abort();
    prefetchController?.abort();
    requestController = null;
    prefetchController = null;
  }

  function syncActiveState(current) {
    if (activeState === current) return;
    abortRequests();
    destroyReader();
    activeState = current;
  }

  function renderFallback(text = "") {
    elements.reader?.classList.add("hidden");
    elements.fallback?.classList.remove("hidden");
    if (elements.fallback) elements.fallback.textContent = text;
  }

  async function renderReader() {
    const current = state();
    syncActiveState(current);
    const session = getSession?.();
    const chunk = current?.chunk;
    if (!session || !current?.path || !chunk) {
      destroyReader();
      renderFallback(t("选择文件查看差异"));
      return;
    }
    const key = [
      session.id,
      current.path,
      current.mode,
      current.cursor,
      current.lineWrapping,
      current.ignoreWhitespace,
      chunk.diff,
    ].join("\u0000");
    if (key === readerKey && reader) return;

    const generation = ++readerGeneration;
    destroyReader();
    readerGeneration = generation;
    renderFallback(t("正在加载 diff..."));
    try {
      const module = await loadReaderModule();
      if (generation !== readerGeneration || state() !== current) return;
      elements.fallback?.classList.add("hidden");
      elements.reader?.classList.remove("hidden");
      if (current.mode === "split" && typeof module.createReadOnlySplitDiffReader === "function") {
        reader = module.createReadOnlySplitDiffReader({
          parent: elements.reader,
          content: chunk.diff || "",
          fileName: current.path,
          lineWrapping: current.lineWrapping,
          labels: { before: t("变更前"), after: t("变更后") },
          oldLineStart: chunk.oldLineStart,
          newLineStart: chunk.newLineStart,
        });
      } else {
        reader = module.createReadOnlyDiffReader({
          parent: elements.reader,
          content: chunk.diff || "",
          fileName: current.path,
          lineWrapping: current.lineWrapping,
        });
      }
      readerKey = key;
    } catch {
      if (generation !== readerGeneration || state() !== current) return;
      destroyReader();
      renderFallback(chunk.diff || t("暂无 diff 内容"));
    }
  }

  function render() {
    const current = state();
    syncActiveState(current);
    const file = current?.file;
    const hasFile = Boolean(current?.path);
    elements.empty?.classList.toggle("hidden", hasFile);
    elements.content?.classList.toggle("hidden", !hasFile);
    if (!current) return;

    // 标题只放文件名，完整路径由下方路径行展示，避免长路径把文件名挤到看不见。
    const titlePath = String(file?.path || current.path || "").replaceAll("\\", "/").replace(/\/+$/g, "");
    elements.title.textContent = titlePath.slice(titlePath.lastIndexOf("/") + 1) || t("文件差异");
    elements.title.title = titlePath;
    elements.path.textContent = file?.previousPath
      ? `${file.previousPath} → ${current.path}`
      : current.path;
    elements.path.title = elements.path.textContent;
    elements.language.textContent = file?.language || t("纯文本");
    elements.status.textContent = t({
      added: "新增",
      modified: "修改",
      deleted: "删除",
      renamed: "重命名",
      unknown: "改动",
    }[file?.status] || "改动");
    elements.error.textContent = current.error || "";
    setPressed(elements.unified, current.mode !== "split");
    setPressed(elements.split, current.mode === "split");
    setPressed(elements.ignoreWhitespace, current.ignoreWhitespace);
    setPressed(elements.wrap, current.lineWrapping);
    const chunk = current.chunk;
    const start = chunk ? Number(chunk.cursor || 0) + 1 : 0;
    const end = chunk ? Math.min(Number(chunk.totalLines || 0), Number(chunk.cursor || 0) + Number(chunk.maxLines || SESSION_DIFF_PAGE_SIZE)) : 0;
    elements.pageStatus.textContent = current.loading
      ? t("加载中")
      : chunk
        ? `${start}–${end} / ${Number(chunk.totalLines || 0)}`
        : "";
    elements.previousPage.disabled = current.loading || current.previousCursors.length === 0;
    elements.nextPage.disabled = current.loading || current.nextCursor === null || current.nextCursor === undefined;
    setDisabled(
      [elements.unified, elements.split, elements.ignoreWhitespace, elements.wrap, elements.previousChange, elements.nextChange],
      !hasFile || current.loading,
    );
    if (hasFile && !current.loading) void renderReader();
    if (current.loading && !chunk) renderFallback(t("正在加载 diff..."));
  }

  async function prefetchNext(current, sessionId, generation) {
    if (current.nextCursor === null || current.nextCursor === undefined) return;
    prefetchController?.abort();
    prefetchController = new AbortController();
    const cursor = Number(current.nextCursor);
    try {
      const payload = await requestJson(
        sessionDiffUrl(sessionId, current.path, {
          cursor,
          ignoreWhitespace: current.ignoreWhitespace,
        }),
        { signal: prefetchController.signal },
      );
      if (generation !== requestGeneration || state() !== current) return;
      current.prefetched = { cursor, chunk: payload.diff || null };
    } catch (error) {
      if (error?.name !== "AbortError") current.prefetched = null;
    }
  }

  async function loadPage(cursor, options = {}) {
    const current = state();
    const session = getSession?.();
    if (!current?.path || !session || current.loading) return;
    const normalizedCursor = Math.max(0, Math.trunc(Number(cursor) || 0));
    const cached = current.prefetched?.cursor === normalizedCursor ? current.prefetched.chunk : null;
    if (cached) {
      current.cursor = normalizedCursor;
      current.chunk = cached;
      current.nextCursor = cached.nextCursor ?? null;
      current.prefetched = null;
      render();
      void prefetchNext(current, session.id, requestGeneration);
      return;
    }

    abortRequests();
    const generation = requestGeneration;
    requestController = new AbortController();
    current.loading = true;
    current.error = "";
    if (options.resetHistory) current.previousCursors = [];
    render();
    try {
      const payload = await requestJson(
        sessionDiffUrl(session.id, current.path, {
          cursor: normalizedCursor,
          ignoreWhitespace: current.ignoreWhitespace,
        }),
        { signal: requestController.signal },
      );
      if (generation !== requestGeneration || state() !== current) return;
      const chunk = payload.diff || null;
      current.cursor = normalizedCursor;
      current.chunk = chunk;
      current.nextCursor = chunk?.nextCursor ?? null;
      current.prefetched = null;
      if (!chunk) current.error = t("暂无 diff 内容");
    } catch (error) {
      if (error?.name === "AbortError" || generation !== requestGeneration || state() !== current) return;
      current.error = error instanceof Error ? error.message : t("加载 diff 失败");
    } finally {
      if (generation === requestGeneration && state() === current) {
        current.loading = false;
        requestController = null;
        render();
        void prefetchNext(current, session.id, generation);
      }
    }
  }

  async function open(file) {
    const current = state();
    const nextPath = String(file?.path || "");
    if (!current || !nextPath) return;
    const changed = current.path !== nextPath;
    if (changed) {
      abortRequests();
      destroyReader();
      resetSessionDiffState(current);
      current.file = file;
      current.path = nextPath;
    } else {
      current.file = file;
    }
    render();
    if (changed || !current.chunk) await loadPage(0, { resetHistory: true });
  }

  function close() {
    abortRequests();
    destroyReader();
  }

  elements.unified?.addEventListener("click", () => {
    const current = state();
    if (!current || current.mode === "unified") return;
    current.mode = "unified";
    render();
  });
  elements.split?.addEventListener("click", () => {
    const current = state();
    if (!current || current.mode === "split") return;
    current.mode = "split";
    render();
  });
  elements.ignoreWhitespace?.addEventListener("click", () => {
    const current = state();
    if (!current?.path || current.loading) return;
    current.ignoreWhitespace = !current.ignoreWhitespace;
    current.chunk = null;
    current.prefetched = null;
    void loadPage(0, { resetHistory: true });
  });
  elements.wrap?.addEventListener("click", () => {
    const current = state();
    if (!current) return;
    current.lineWrapping = !current.lineWrapping;
    reader?.setLineWrapping?.(current.lineWrapping);
    render();
  });
  elements.previousChange?.addEventListener("click", () => reader?.revealPreviousChange?.());
  elements.nextChange?.addEventListener("click", () => reader?.revealNextChange?.());
  elements.previousPage?.addEventListener("click", () => {
    const current = state();
    const cursor = current?.previousCursors.pop();
    if (cursor === undefined) return;
    void loadPage(cursor);
  });
  elements.nextPage?.addEventListener("click", () => {
    const current = state();
    if (!current || current.nextCursor === null || current.nextCursor === undefined) return;
    current.previousCursors.push(current.cursor);
    void loadPage(current.nextCursor);
  });

  return { open, close, render, loadPage, destroy: close };
}
