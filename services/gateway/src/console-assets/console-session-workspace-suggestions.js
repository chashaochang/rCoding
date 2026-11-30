import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export const SESSION_WORKSPACE_CACHE_LIMIT = 200;
// 已知项目目录最多 200 项，一次呈现在滚动列表内，不能把第 9 项之后永久藏起来。
export const SESSION_WORKSPACE_RENDER_LIMIT = SESSION_WORKSPACE_CACHE_LIMIT;

function searchText(value) {
  return String(value || "").trim().replace(/\\/g, "/").toLowerCase();
}

export function normalizeSessionWorkspaceOptions(workspaces = []) {
  const seen = new Set();
  const options = [];
  for (const workspace of (Array.isArray(workspaces) ? workspaces : []).slice(0, SESSION_WORKSPACE_CACHE_LIMIT)) {
    const path = String(workspace?.id || "").trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const label = String(workspace.label || "").trim();
    options.push({ path, label, searchText: searchText(`${path}\n${label}`) });
  }
  return options;
}

export function selectSessionWorkspaceSuggestions(options, query) {
  const needle = searchText(query);
  const matches = [];
  for (const option of options) {
    if (needle && !option.searchText.includes(needle)) continue;
    matches.push(option);
    if (matches.length >= SESSION_WORKSPACE_RENDER_LIMIT) break;
  }
  return matches;
}

export function createSessionWorkspaceSuggestionsController({
  input,
  list,
  dropdown,
  search,
  preview,
  isAvailable = () => !input.disabled,
  documentRef = input.ownerDocument,
}) {
  let options = [];
  let matches = [];
  let open = false;
  let activeIndex = -1;
  let renderedSignature = "";

  function close(preserveIntent = false) {
    if (!preserveIntent) open = false;
    activeIndex = -1;
    list.hidden = true;
    dropdown.hidden = true;
    search.setAttribute("aria-expanded", "false");
    search.removeAttribute("aria-activedescendant");
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function updateActiveOption() {
    for (const [index, row] of [...list.children].entries()) {
      const active = index === activeIndex;
      row.classList.toggle("active", active);
      const selected = active ? "true" : "false";
      if (row.getAttribute("role") === "option" && row.getAttribute("aria-selected") !== selected) {
        row.setAttribute("aria-selected", selected);
      }
    }
    const focusInput = documentRef.activeElement === search ? search : input;
    input.removeAttribute("aria-activedescendant");
    search.removeAttribute("aria-activedescendant");
    const row = activeIndex >= 0 ? list.children[activeIndex] : null;
    if (row) {
      focusInput.setAttribute("aria-activedescendant", row.id);
    }
  }

  function render() {
    const value = input.value;
    if (preview.textContent !== value) preview.textContent = value;
    preview.hidden = !value;
    if (input.title !== value) input.title = value;
    if (!open || !isAvailable() || input.disabled) {
      close();
      return;
    }
    if (options.length === 0) {
      // 首次概要可能尚未返回，保留用户打开候选的意图，数据到达后继续显示。
      matches = [];
      renderedSignature = "";
      close(true);
      return;
    }
    // 当前路径与筛选词独立：打开默认看全部，搜索绝不改写待提交的工作区。
    const nextMatches = selectSessionWorkspaceSuggestions(options, search.value);
    const signature = JSON.stringify([nextMatches.map(({ path, label }) => [path, label]), t("没有匹配的工作区")]);
    // 摘要和会话消息会频繁刷新；候选未变时保留节点与列表滚动位置。
    if (signature !== renderedSignature) {
      renderedSignature = signature;
      matches = nextMatches;
      activeIndex = -1;
      list.replaceChildren();
      for (const [index, option] of matches.entries()) {
        const row = documentRef.createElement("button");
        row.type = "button";
        row.tabIndex = -1;
        row.id = `${list.id}-option-${index}`;
        row.className = "session-workspace-suggestion";
        row.dataset.workspaceIndex = String(index);
        row.setAttribute("role", "option");
        row.title = option.path;
        if (option.label && option.label !== option.path) {
          const label = documentRef.createElement("strong");
          label.textContent = option.label;
          row.append(label);
        }
        const path = documentRef.createElement("span");
        path.className = "session-workspace-suggestion-path";
        path.textContent = option.path;
        row.append(path);
        list.append(row);
      }
      if (matches.length === 0) {
        const empty = documentRef.createElement("div");
        empty.className = "session-workspace-suggestion-empty";
        empty.textContent = t("没有匹配的工作区");
        list.append(empty);
      }
      list.scrollTop = 0;
    }
    list.hidden = false;
    dropdown.hidden = false;
    input.setAttribute("aria-expanded", "true");
    search.setAttribute("aria-expanded", "true");
    updateActiveOption();
  }

  function sync(workspaces) {
    const wasHidden = list.hidden;
    options = normalizeSessionWorkspaceOptions(workspaces);
    render();
    if (wasHidden && !list.hidden) revealSuggestions();
  }

  function revealSuggestions() {
    if (list.hidden) return;
    const body = input.closest?.(".session-create-body");
    if (!body) return;
    const bodyRect = body.getBoundingClientRect();
    const inputRect = input.getBoundingClientRect();
    const listRect = dropdown.getBoundingClientRect();
    // 软键盘/矮窗口下只滚动表单正文，并限制位移，保证目录框不会随候选移出可视区。
    const delta = Math.min(listRect.bottom - bodyRect.bottom, inputRect.top - bodyRect.top - 6);
    if (delta > 0) body.scrollTop += delta;
  }

  function select(index) {
    if (!isAvailable() || input.disabled || !matches[index]) return;
    input.value = matches[index].path;
    input.dispatchEvent(new documentRef.defaultView.Event("input", { bubbles: true }));
    input.dispatchEvent(new documentRef.defaultView.Event("change", { bubbles: true }));
    input.focus({ preventScroll: true });
    close();
    render();
  }

  function show() {
    if (!open) search.value = "";
    open = true;
    render();
    revealSuggestions();
  }

  input.addEventListener("focus", show);
  input.addEventListener("click", show);
  input.addEventListener("input", () => {
    if (!open) search.value = "";
    open = documentRef.activeElement === input;
    activeIndex = -1;
    render();
    revealSuggestions();
  });
  input.addEventListener("blur", (event) => {
    if (!dropdown.contains(event.relatedTarget)) close();
  });
  search.addEventListener("input", () => {
    activeIndex = -1;
    render();
  });
  function onKeyDown(event) {
    if (event.isComposing || !isAvailable() || input.disabled) return;
    if (event.key === "Escape" && open && !list.hidden) {
      event.preventDefault();
      event.stopPropagation();
      input.focus({ preventScroll: true });
      close();
    } else if (event.key === "Tab") {
      // Tab 从路径框进入下拉搜索；其他焦点离开交给 focusout 判断。
      if (documentRef.activeElement === input && !event.shiftKey && open && !dropdown.hidden) {
        event.preventDefault();
        search.focus({ preventScroll: true });
      }
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      show();
      if (!open || matches.length === 0) return;
      revealSuggestions();
      const step = event.key === "ArrowDown" ? 1 : -1;
      activeIndex = activeIndex < 0 ? (step > 0 ? 0 : matches.length - 1)
        : (activeIndex + step + matches.length) % matches.length;
      updateActiveOption();
      // 只滚动候选自身，避免 scrollIntoView 将输入框滚出弹窗可视区。
      const rowRect = list.children[activeIndex].getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (rowRect.bottom > listRect.bottom) list.scrollTop += rowRect.bottom - listRect.bottom;
      if (rowRect.top < listRect.top) list.scrollTop -= listRect.top - rowRect.top;
    } else if (event.key === "Enter" && open && (activeIndex >= 0 || documentRef.activeElement === search)) {
      event.preventDefault();
      event.stopPropagation();
      if (activeIndex >= 0) select(activeIndex);
    }
  }
  input.addEventListener("keydown", onKeyDown);
  search.addEventListener("keydown", onKeyDown);
  list.addEventListener("mousedown", (event) => {
    if (event.target.closest?.("[data-workspace-index]")) event.preventDefault();
  });
  list.addEventListener("click", (event) => {
    const row = event.target.closest?.("[data-workspace-index]");
    if (!row || !list.contains(row)) return;
    event.preventDefault();
    select(Number(row.dataset.workspaceIndex));
  });
  dropdown.addEventListener("focusout", (event) => {
    if (event.relatedTarget !== input && !dropdown.contains(event.relatedTarget)) close();
  });
  documentRef.defaultView.addEventListener?.("resize", revealSuggestions, { passive: true });
  documentRef.defaultView.visualViewport?.addEventListener("resize", revealSuggestions, { passive: true });
  render();
  return { sync, render, close };
}
