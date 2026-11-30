import { createWorkspaceGitDiffView } from "./console-workspace-git-diff-view.js?v=console-workspace-git-20261008-schedule-recovery-20261020-git-navigation-20261105";

const EN = {
  "切换分支": "Switch branch", "搜索分支…": "Search branches…", "本地": "Local", "远程": "Remote",
  "当前": "Current", "已占用": "In use", "没有匹配的分支": "No matching branches", "切换中…": "Switching…",
  "加载中…": "Loading…", "返回会话": "Back to conversation", "统一": "Unified", "并排": "Side by side",
  "换行": "Wrap", "上一页": "Previous", "下一页": "Next", "文件差异": "File diff", "重试": "Retry",
  "加载更多": "Load more", "没有文本差异。": "No text changes.", "二进制文件，无法显示文本差异。": "Binary file; no text diff.",
  "变更前": "Before", "变更后": "After", "此提交没有文件变更。": "No file changes in this commit.",
};
export function createWorkspaceGitExplorer({ document, controller, requestJson, loadReaderModule, getLocale, t, formatDateTime, workbench, host, branchHost }) {
  const tr = text => getLocale().startsWith("en") && EN[text] ? EN[text] : t(text);
  let workspace = "", generation = 0, branchAbort = null, branchTimer = null, switchPending = false;
  const requests = new Set();
  const node = (tag, className, text = "") => { const n = document.createElement(tag); n.className = className; n.textContent = text; return n; };
  function request(route, params, signal) {
    const query = new URLSearchParams({ workspacePath: workspace });
    for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null) query.set(key, String(value));
    return requestJson("/filesystem/workspace/" + route + "?" + query, { method: "GET", signal });
  }
  const diff = createWorkspaceGitDiffView({ document, host, workbench, request, loadReaderModule, t: tr });
  const popup = node("div", "workspace-git-branches"); popup.hidden = true;
  popup.setAttribute("role", "dialog"); popup.setAttribute("aria-label", tr("切换分支"));
  const search = node("input", "workspace-git-branch-search"); search.type = "search";
  search.placeholder = tr("搜索分支…"); search.setAttribute("aria-label", tr("搜索分支…")); search.maxLength = 256;
  const branchList = node("div", "workspace-git-branch-list"); branchList.tabIndex = 0;
  const branchStatus = node("p", "workspace-git-status"); branchStatus.setAttribute("role", "status");
  const moreBranches = node("button", "ghost-button", tr("加载更多")); moreBranches.type = "button";
  popup.append(search, branchList, branchStatus, moreBranches); branchHost.append(popup);
  let branches = [], branchOffset = 0, branchMore = false, branchLoading = false, branchTrigger = null;
  function closeBranches(focus = false) {
    popup.hidden = true; branchAbort?.abort(); clearTimeout(branchTimer); branchLoading = false;
    branchTrigger?.setAttribute("aria-expanded", "false");
    if (focus && branchTrigger?.isConnected) branchTrigger.focus();
  }
  async function loadBranches(more = false) {
    if (branchLoading && more || switchPending || popup.hidden) return;
    branchAbort?.abort(); const abort = new AbortController(); branchAbort = abort;
    const expected = generation; branchLoading = true; branchStatus.textContent = tr("加载中…"); moreBranches.disabled = true;
    if (!more) { branches = []; branchOffset = 0; branchList.replaceChildren(); }
    try {
      const data = await request("git-branches", { query: search.value, offset: branchOffset }, abort.signal);
      if (abort.signal.aborted || expected !== generation || popup.hidden) return;
      branches.push(...data.entries); branchOffset = data.nextOffset; branchMore = data.hasMore;
      for (const branch of data.entries) {
        const row = node("button", "workspace-git-branch-option"); row.type = "button";
        row.disabled = branch.current || branch.occupied;
        const label = node("span", "", branch.name); label.title = branch.name;
        row.append(label, node("small", "", tr(branch.current ? "当前" : branch.occupied ? "已占用" : branch.remote ? "远程" : "本地")));
        row.addEventListener("click", () => void switchBranch(branch.ref)); branchList.append(row);
      }
      branchStatus.textContent = branches.length ? "" : tr("没有匹配的分支");
      moreBranches.hidden = !branchMore; moreBranches.textContent = tr("加载更多");
    } catch (error) {
      if (abort.signal.aborted || expected !== generation) return;
      branchStatus.textContent = error?.message || tr("无法读取 Git 数据，请重试。");
      moreBranches.hidden = false; moreBranches.textContent = tr("重试");
    } finally { if (branchAbort === abort) { branchLoading = false; moreBranches.disabled = false; } }
  }
  async function switchBranch(ref) {
    if (switchPending) return;
    const expected = generation, target = workspace;
    switchPending = true; branchStatus.textContent = tr("切换中…"); search.disabled = moreBranches.disabled = true;
    for (const button of branchList.querySelectorAll("button")) button.disabled = true;
    try {
      await requestJson("/filesystem/workspace/git-switch", { method: "POST", body: JSON.stringify({ workspacePath: target, ref,
        expectedHead: controller.getView().files?.commit?.hash }) });
      controller.invalidate(target);
      if (expected !== generation || workspace !== target) return;
      diff.close(); closeBranches(); await controller.reload();
    } catch (error) {
      if (expected !== generation) return;
      branchStatus.textContent = error?.message || tr("无法读取 Git 数据，请重试。");
      for (const [index, button] of [...branchList.querySelectorAll("button")].entries()) button.disabled = branches[index].current || branches[index].occupied;
    } finally { switchPending = false; search.disabled = moreBranches.disabled = false; }
  }
  search.addEventListener("input", () => { branchAbort?.abort(); clearTimeout(branchTimer); branchTimer = setTimeout(() => void loadBranches(), 180); });
  moreBranches.addEventListener("click", () => void loadBranches(branches.length > 0));
  branchList.addEventListener("scroll", () => {
    if (branchMore && !branchLoading && !switchPending && branchList.scrollHeight - branchList.scrollTop - branchList.clientHeight < 60) void loadBranches(true);
  }, { passive: true });
  popup.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.stopPropagation(); closeBranches(true); }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      const buttons = [...branchList.querySelectorAll("button:not(:disabled)")];
      if (!buttons.length) return;
      event.preventDefault(); const index = buttons.indexOf(document.activeElement);
      buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (!popup.hidden && !popup.contains(event.target) && !branchTrigger?.contains(event.target)) closeBranches();
  });
  function openBranches(trigger) {
    if (!popup.hidden) return closeBranches(true);
    branchTrigger = trigger; trigger.setAttribute("aria-expanded", "true");
    popup.hidden = false; search.value = ""; search.focus(); void loadBranches();
  }
  function openFile(file, options, trigger) {
    diff.open(file, options, trigger);
    for (const row of workbench.querySelectorAll(".session-git-file-button.is-selected")) row.classList.remove("is-selected");
    trigger?.classList.add("is-selected");
  }
  function createCommit(commit) {
    const details = node("details", "workspace-git-commit-details");
    const summary = node("summary", "workspace-git-commit-summary");
    summary.append(node("strong", "session-git-commit-subject", commit.subject || t("无提交说明")),
      node("span", "session-git-commit-meta", `${commit.shortHash} · ${commit.author} · ${formatDateTime(commit.committedAt)}`));
    const list = node("div", "workspace-git-commit-files"); list.tabIndex = 0;
    const status = node("p", "workspace-git-status"); status.setAttribute("role", "status");
    const more = node("button", "ghost-button", tr("加载更多")); more.type = "button"; more.hidden = true;
    details.append(summary, list, status, more);
    let offset = 0, loaded = false, loading = false, hasMore = false, abort = null;
    async function load() {
      if (loading || (loaded && !hasMore)) return;
      loading = true; status.textContent = tr("加载中…"); more.disabled = true;
      const expected = generation; abort = new AbortController(); const currentAbort = abort; requests.add(abort);
      try {
        const data = await request("git-commit-files", { commit: commit.hash, offset }, abort.signal);
        if (expected !== generation || !details.isConnected || currentAbort.signal.aborted) return;
        for (const file of data.entries) {
          const row = node("button", "session-git-file-button"); row.type = "button"; row.title = file.path;
          row.append(node("span", "session-git-file-path", file.path), node("span", "session-git-file-status", file.status));
          row.addEventListener("click", () => openFile(file, { commit: commit.hash }, row)); list.append(row);
        }
        offset = data.nextOffset; hasMore = data.hasMore; loaded = true;
        status.textContent = offset ? "" : tr("此提交没有文件变更。"); more.hidden = !hasMore; more.textContent = tr("加载更多");
      } catch (error) {
        if (expected !== generation || currentAbort.signal.aborted) return;
        status.textContent = error?.message || tr("无法读取 Git 数据，请重试。"); more.hidden = false; more.textContent = tr("重试");
      } finally { requests.delete(currentAbort); loading = false; more.disabled = false; }
    }
    details.addEventListener("toggle", () => { if (details.open && !loaded) void load(); });
    more.addEventListener("click", () => void load());
    list.addEventListener("scroll", () => {
      if (details.open && hasMore && list.scrollHeight - list.scrollTop - list.clientHeight < 100) void load();
    }, { passive: true });
    return details;
  }
  function sync(view) {
    if (view.active && view.workspacePath === workspace) return;
    generation++; workspace = view.active ? view.workspacePath : "";
    closeBranches(); diff.close(); for (const abort of requests) abort.abort(); requests.clear();
    for (const details of branchHost.querySelectorAll(".workspace-git-commit-details[open]")) details.open = false;
  }
  return { openBranches, openFile, createCommit, sync };
}
