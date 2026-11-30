import { workspaceGitGroups, workspaceGitStatusLabel } from "./console-workspace-git-data.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105-tool-floats-20261120";

function node(document, tag, className, text = "") {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = text;
  return result;
}

/** 只重绘发生变化的 Git 列表，加载标记和聊天事件不触发全量文件分组。 */
export function createWorkspaceGitView({
  document, elements, controller, t, tf, formatDateTime, getLocale,
  onBranch = () => {}, onFile = () => {}, createCommit = null,
}) {
  const positions = new Map();
  let currentPath = "";
  let kind = "files";
  let locale = "";
  let lastFiles = null;
  let lastHistory = null;
  let lastSummary = null;
  let fileRows = new Map();
  let fileGroups = new Map();
  let historyRows = new Map();
  let historyList = null;
  const scrollStates = { files: { top: 0, intent: false }, history: { top: 0, intent: false } };

  function remember() {
    if (!currentPath) return;
    const saved = positions.get(currentPath) || { files: 0, history: 0 };
    positions.delete(currentPath);
    // 隐藏列表的布局位置为0，只记录可见列表，保留另一页签上次位置。
    positions.set(currentPath, { ...saved, kind, [kind]: elements[kind + "List"].scrollTop });
    while (positions.size > 8) positions.delete(positions.keys().next().value);
  }
  function select(next, focus = false, restore = false) {
    const changed = kind !== next;
    if (changed) remember();
    kind = next;
    for (const name of ["files", "history"]) {
      const selected = kind === name;
      elements[name + "Section"].classList.toggle("hidden", !selected);
      elements[name + "Tab"].setAttribute("aria-selected", String(selected));
      elements[name + "Tab"].tabIndex = selected ? 0 : -1;
    }
    if (changed || restore) {
      // 必须先显示页签再恢复scrollTop，否则浏览器会把恢复位置钳制为0。
      elements[kind + "List"].scrollTop = positions.get(currentPath)?.[kind] || 0;
      scrollStates[kind].top = elements[kind + "List"].scrollTop;
      scrollStates[kind].intent = false;
    }
    remember();
    if (focus) elements[kind + "Tab"].focus();
  }
  for (const name of ["files", "history"]) {
    elements[name + "Tab"].addEventListener("click", () => select(name));
    elements[name + "Tab"].addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      select(event.key === "Home" ? "files" : event.key === "End" ? "history"
        : kind === "files" ? "history" : "files", true);
    });
    elements[name + "More"].addEventListener("click", () => {
      const view = controller.getView();
      void (view[name + "RefreshRequired"] || !view[name] || (view[name + "Error"] && !view[name + "ErrorMore"])
        ? controller.refresh() : controller.loadMore(name));
    });
    const scrollState = scrollStates[name];
    const listElement = elements[name + "List"];
    let touchY = null;
    listElement.addEventListener("wheel", (event) => { if (event.deltaY > 0) scrollState.intent = true; }, { passive: true });
    listElement.addEventListener("touchstart", (event) => {
      touchY = event.touches[0]?.clientY;
      scrollState.intent = false;
    }, { passive: true });
    listElement.addEventListener("touchmove", (event) => {
      const nextY = event.touches[0]?.clientY;
      if (touchY !== null && nextY < touchY) scrollState.intent = true;
      touchY = nextY;
    }, { passive: true });
    listElement.addEventListener("keydown", (event) => {
      if (["ArrowDown", "PageDown", "End", " "].includes(event.key)) scrollState.intent = true;
    });
    elements[name + "List"].addEventListener("scroll", () => {
      const list = elements[name + "List"];
      const downward = list.scrollTop > scrollState.top;
      scrollState.top = list.scrollTop;
      remember();
      const view = controller.getView();
      // 只响应可见列表的实际向下滚动；重布局和初次短列表不能形成连续预读。
      if (view.active && kind === name && downward && scrollState.intent && !view[name + "Error"]
        && list.scrollHeight - list.scrollTop - list.clientHeight < 180) {
        scrollState.intent = false;
        void controller.loadMore(name);
      }
    }, { passive: true });
  }
  elements.refresh.addEventListener("click", () => void controller.refresh());

  function empty(target, message) {
    target.append(node(document, "p", "session-git-empty", t(message)));
  }
  function summary(view) {
    const data = view.files;
    const target = elements.summary;
    target.replaceChildren();
    if (!data || data.state !== "repository") return;
    const branch = node(document, "button", "session-git-branch");
    branch.type = "button";
    branch.setAttribute("aria-label", t("切换分支"));
    branch.setAttribute("aria-haspopup", "dialog");
    const icon = node(document, "span", "session-git-branch-icon", "⑂");
    icon.setAttribute("aria-hidden", "true");
    const name = node(document, "strong", "", data.detached ? t("分离 HEAD") : data.branch || t("未知分支"));
    branch.title = data.repositoryRoot || view.workspacePath;
    branch.append(icon, name, node(document, "span", "session-git-branch-chevron", "⌄"));
    branch.addEventListener("click", () => onBranch(branch));
    target.append(branch);
  }

  function files(view) {
    const target = elements.filesContent;
    const data = view.files;
    const append = data && lastFiles && data.snapshotId === lastFiles.snapshotId
      && data.entries.length > lastFiles.entries.length && lastFiles.entries.every((item, i) => item === data.entries[i]);
    if (!append) { target.replaceChildren(); fileRows = new Map(); fileGroups = new Map(); }
    if (!data) return empty(target, view.filesLoading ? "正在读取 Git 状态" : "无法读取 Git 数据，请重试。");
    if (data.state !== "repository") return empty(target, "当前工作区不是 Git 仓库。");
    if (data.entries.length === 0) return empty(target, "当前没有文件变化。");
    const groups = workspaceGitGroups(data.entries);
    for (const [name, label] of [["staged", "已暂存"], ["unstaged", "未暂存"], ["untracked", "未跟踪"]]) {
      if (!groups[name].length) continue;
      let group = fileGroups.get(name);
      if (!group) {
        const section = node(document, "section", "session-git-group");
        const heading = node(document, "h4", "", t(label));
        heading.append(node(document, "span", "session-git-group-count", String(groups[name].length)));
        section.append(heading);
        const list = node(document, "ul", "session-git-file-group");
        section.append(list); target.append(section);
        group = { section, list, heading }; fileGroups.set(name, group);
      }
      group.heading.children[0].textContent = String(groups[name].length);
      for (const entry of groups[name]) {
        const key = name + "\0" + entry.path;
        if (fileRows.has(key)) continue;
        const row = node(document, "li", "session-git-file");
        const button = node(document, "button", "session-git-file-button");
        button.type = "button";
        button.addEventListener("click", () => onFile(entry, { group: name }, button));
        const status = workspaceGitStatusLabel(entry, name);
        button.append(node(document, "span", "session-git-file-status" + (status === "冲突" ? " is-conflict" : ""), t(status)));
        const paths = node(document, "div", "session-git-file-paths");
        const path = node(document, "span", "session-git-file-path", entry.path);
        path.title = entry.path;
        paths.append(path);
        if (entry.originalPath) paths.append(node(document, "small", "session-git-original-path",
          tf("原路径：{path}", { path: entry.originalPath })));
        button.append(paths);
        row.append(button);
        group.list.append(row);
        fileRows.set(key, row);
      }
    }
  }
  function history(view) {
    const target = elements.historyContent;
    const data = view.history;
    const append = data && lastHistory && data.snapshotHead === lastHistory.snapshotHead
      && data.entries.length > lastHistory.entries.length && lastHistory.entries.every((item, i) => item === data.entries[i]);
    if (!append) { target.replaceChildren(); historyRows = new Map(); historyList = null; }
    if (!data) return empty(target, view.historyLoading ? "正在读取提交记录" : "无法读取 Git 数据，请重试。");
    if (data.state !== "repository") return empty(target, "当前工作区不是 Git 仓库。");
    if (!data.entries.length) return empty(target, "仓库暂无提交记录。");
    const list = historyList || node(document, "ol", "session-git-commits");
    if (!historyList) { historyList = list; target.append(list); }
    for (const entry of data.entries) {
      if (historyRows.has(entry.hash)) continue;
      historyRows.set(entry.hash, true);
      const row = node(document, "li", "session-git-commit");
      if (createCommit) { row.append(createCommit(entry)); list.append(row); continue; }
      row.append(node(document, "strong", "session-git-commit-subject", entry.subject || t("无提交说明")));
      const meta = node(document, "div", "session-git-commit-meta");
      meta.append(node(document, "span", "session-git-author", entry.author));
      const time = node(document, "time", "", formatDateTime(entry.committedAt));
      time.dateTime = entry.committedAt || "";
      meta.append(time);
      row.append(meta);
      const hash = node(document, "code", "session-git-hash", entry.shortHash);
      hash.title = entry.hash;
      row.append(hash);
      list.append(row);
    }
  }
  function footer(view, name) {
    const data = view[name];
    const loading = view[name + "Loading"] || view[name + "MoreLoading"];
    const error = view[name + "Error"];
    const message = elements[name + "Message"];
    message.textContent = error ? t(error) : loading
      ? t(name === "files" ? "正在读取 Git 状态" : "正在读取提交记录")
      : data?.truncated ? t("读取未完成，请重试。")
      : data?.entries.length ? tf(name === "files" ? "已读取 {count} 个文件" : "已加载 {count} 条提交",
        { count: data.entries.length }) : "";
    message.classList.toggle("is-error", Boolean(error));
    const button = elements[name + "More"];
    button.classList.toggle("hidden", !error && !data?.hasMore);
    button.disabled = Boolean(loading || !view.active);
    button.textContent = t(view[name + "RefreshRequired"] ? "刷新" : error ? "重试" : "加载更多");
  }

  function render(view = controller.getView(), force = false) {
    const changedWorkspace = currentPath !== view.workspacePath;
    if (changedWorkspace) {
      remember();
      currentPath = view.workspacePath;
      kind = positions.get(currentPath)?.kind || "files";
      lastFiles = lastHistory = lastSummary = null;
    }
    const changedLocale = locale !== getLocale();
    locale = getLocale();
    if (force || changedLocale || lastSummary !== view.files) { summary(view); lastSummary = view.files; }
    if (force || changedLocale || lastFiles !== view.files || !view.files) { files(view); lastFiles = view.files; }
    if (force || changedLocale || lastHistory !== view.history || !view.history) { history(view); lastHistory = view.history; }
    elements.refresh.disabled = Boolean(view.filesLoading || view.historyLoading || view.filesMoreLoading || view.historyMoreLoading || !view.active);
    footer(view, "files");
    footer(view, "history");
    select(kind, false, changedWorkspace);
  }

  return { render, clear() {
    positions.clear(); currentPath = ""; lastFiles = lastHistory = lastSummary = null;
    fileRows.clear(); fileGroups.clear(); historyRows.clear(); historyList = null;
    elements.summary.replaceChildren(); elements.filesContent.replaceChildren(); elements.historyContent.replaceChildren();
  } };
}
