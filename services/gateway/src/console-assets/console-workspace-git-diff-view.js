function element(document, tag, className, text = "") {
  const node = document.createElement(tag); node.className = className; node.textContent = text; return node;
}

/** Diff 使用主工作区，保留聊天 DOM 和输入草稿；一次只加载一个文件的 300 行。 */
export function createWorkspaceGitDiffView({ document, host, workbench, request, loadReaderModule, t }) {
  const panel = element(document, "section", "workspace-git-diff");
  panel.hidden = true; panel.setAttribute("aria-label", t("文件差异"));
  const toolbar = element(document, "header", "workspace-git-diff-toolbar");
  const title = element(document, "strong", "workspace-git-diff-title");
  const actions = element(document, "div", "workspace-git-diff-actions");
  const button = (text, action) => {
    const node = element(document, "button", "ghost-button", t(text)); node.type = "button";
    node.addEventListener("click", action); actions.append(node); return node;
  };
  let split = false, wrap = false, selection = null, chunk = null, generation = 0, reader = null, controller = null, source = null;
  let previous = [], pendingCursor = 0;
  const unifiedButton = button("统一", () => { split = false; void renderReader(); });
  const splitButton = button("并排", () => { split = true; void renderReader(); });
  const wrapButton = button("换行", () => { wrap = !wrap; void renderReader(); });
  const closeButton = button("返回会话", () => close(true));
  toolbar.append(title, actions);
  const path = element(document, "div", "workspace-git-diff-path");
  const status = element(document, "div", "workspace-git-diff-status"); status.setAttribute("role", "status");
  const content = element(document, "div", "workspace-git-diff-content");
  const fallback = element(document, "pre", "session-diff-fallback");
  const readerHost = element(document, "div", "session-diff-reader");
  content.append(readerHost, fallback);
  const footer = element(document, "footer", "workspace-git-diff-footer");
  const prevButton = element(document, "button", "ghost-button", t("上一页")); prevButton.type = "button";
  const nextButton = element(document, "button", "ghost-button", t("下一页")); nextButton.type = "button";
  const pageInfo = element(document, "span", "");
  const retry = element(document, "button", "ghost-button", t("重试")); retry.type = "button"; retry.hidden = true;
  retry.addEventListener("click", () => void load(pendingCursor));
  prevButton.addEventListener("click", async () => {
    const cursor = previous.at(-1); if (cursor !== undefined && await load(cursor)) previous.pop();
    prevButton.disabled = !previous.length;
  });
  nextButton.addEventListener("click", async () => {
    const cursor = chunk?.cursor || 0;
    if (chunk?.nextCursor !== null && await load(chunk.nextCursor)) previous.push(cursor);
    prevButton.disabled = !previous.length;
  });
  footer.append(prevButton, pageInfo, nextButton, retry);
  panel.append(toolbar, path, status, content, footer); host.append(panel);
  panel.addEventListener("keydown", event => { if (event.key === "Escape") { event.stopPropagation(); close(true); } });
  function disposeReader() { reader?.destroy?.(); reader = null; readerHost.replaceChildren(); }
  async function renderReader() {
    const expected = generation, current = chunk;
    unifiedButton.setAttribute("aria-pressed", String(!split)); splitButton.setAttribute("aria-pressed", String(split));
    wrapButton.setAttribute("aria-pressed", String(wrap));
    disposeReader(); readerHost.hidden = true; fallback.hidden = false;
    fallback.textContent = current?.binary ? t("二进制文件，无法显示文本差异。") : current?.diff || t("没有文本差异。");
    if (!current?.diff || current.binary) return;
    const mode = split, wrapping = wrap;
    try {
      const module = await loadReaderModule();
      if (expected !== generation || current !== chunk || mode !== split || wrapping !== wrap || panel.hidden) return;
      disposeReader(); readerHost.hidden = false; fallback.hidden = true;
      const create = mode ? module.createReadOnlySplitDiffReader : module.createReadOnlyDiffReader;
      reader = create({ parent: readerHost, content: current.diff, fileName: selection.path, lineWrapping: wrapping,
        labels: { before: t("变更前"), after: t("变更后") }, oldLineStart: current.oldLineStart, newLineStart: current.newLineStart });
    } catch { readerHost.hidden = true; fallback.hidden = false; }
  }
  async function load(cursor = 0) {
    const expected = ++generation; pendingCursor = cursor;
    controller?.abort(); controller = new AbortController();
    prevButton.disabled = nextButton.disabled = true; retry.hidden = true;
    status.textContent = t("加载中…");
    try {
      const data = await request("git-diff", { ...selection, cursor, ...(cursor ? { snapshotId: chunk?.snapshotId } : {}) }, controller.signal);
      if (expected !== generation || panel.hidden) return false;
      chunk = data; status.textContent = "";
      pageInfo.textContent = `${data.totalLines ? (data.cursor || 0) + 1 : 0}–${Math.min((data.cursor || 0) + 300, data.totalLines)} / ${data.totalLines}`;
      prevButton.disabled = !previous.length; nextButton.disabled = data.nextCursor === null;
      await renderReader(); return true;
    } catch (error) {
      if (expected !== generation || controller.signal.aborted) return false;
      status.textContent = error?.message || t("无法读取 Git 数据，请重试。");
      retry.hidden = false;
      // 工作区快照已改变时从第一页重新读取，防止把不同版本的 diff 拼接。
      if (error?.code === "workspace_git_changed") { pendingCursor = 0; previous = []; }
      return false;
    }
  }
  function close(restoreFocus = false) {
    generation++; controller?.abort(); disposeReader(); chunk = selection = null;
    panel.hidden = true; host.classList.remove("git-diff-open"); workbench.classList.remove("git-diff-visible");
    for (const child of host.children) if (child !== panel && child.dataset.gitInert === "true") { child.inert = false; delete child.dataset.gitInert; }
    if (restoreFocus && source?.isConnected) source.focus({ preventScroll: true });
  }
  function open(file, options = {}, trigger) {
    generation++; controller?.abort(); disposeReader(); chunk = null; previous = []; source = trigger;
    selection = { path: file.path, ...(file.originalPath ? { originalPath: file.originalPath } : {}), ...options };
    title.textContent = file.path.split("/").at(-1); title.title = file.path;
    path.textContent = [options.commit?.slice(0, 8), file.originalPath ? `${file.originalPath} → ${file.path}` : file.path].filter(Boolean).join(" · ");
    panel.hidden = false; host.classList.add("git-diff-open"); workbench.classList.add("git-diff-visible");
    for (const child of host.children) if (child !== panel && !child.inert) { child.dataset.gitInert = "true"; child.inert = true; }
    fallback.hidden = false; fallback.textContent = ""; closeButton.focus({ preventScroll: true });
    void load();
  }
  return { open, close };
}
