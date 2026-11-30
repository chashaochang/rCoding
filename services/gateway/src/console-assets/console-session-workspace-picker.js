const DEFAULT_DIRECTORY_LIMIT = 500;

function normalizedPickerPath(value) {
  const path = String(value || "").replaceAll("\\", "/");
  const withoutTrailingSlash = path.length > 1
    ? path.replace(/\/+$/, "")
    : path;
  return /^[A-Za-z]:\//.test(withoutTrailingSlash)
    ? withoutTrailingSlash.toLowerCase()
    : withoutTrailingSlash;
}

export function workspacePathWithinRoot(candidatePath, rootPath) {
  const candidate = normalizedPickerPath(candidatePath);
  const root = normalizedPickerPath(rootPath);
  if (!candidate || !root) return false;
  if (candidate === root) return true;
  return root === "/"
    ? candidate.startsWith("/")
    : candidate.startsWith(`${root}/`);
}

export function selectWorkspacePickerRoot(currentPath, roots = []) {
  return [...roots]
    .filter((root) => workspacePathWithinRoot(currentPath, root))
    .sort((left, right) => normalizedPickerPath(right).length - normalizedPickerPath(left).length)[0]
    || "";
}

export function selectWorkspacePickerStartPath(
  currentPath,
  roots = [],
  defaultRoot = "",
) {
  if (selectWorkspacePickerRoot(currentPath, roots)) {
    return String(currentPath || "");
  }
  if (roots.includes(defaultRoot)) {
    return defaultRoot;
  }
  return roots[0] || "";
}

function createElement(tagName, className = "", content = "") {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

export function createSessionWorkspacePickerController({
  state,
  elements,
  requestJson,
  refreshSelect = () => {},
  isCreateLoading = () => false,
}) {
  const rootCopy = {
    "添加根目录": "Add root folder", "根目录路径": "Root folder path",
    "输入 Gateway 所在机器的绝对路径": "Enter an absolute path on the Gateway machine",
    "添加后，已连接的客户端可访问此目录及其子目录。请选择存放项目的目录。": "Connected clients can access this folder and its subfolders. Choose a folder containing your projects.",
    "授权并添加": "Authorize and add", "添加根目录失败": "Failed to add root folder",
    "授权目录响应无效，请刷新后重试": "Invalid root folder response. Refresh and retry.",
  };
  const rootText = (text) => getConsoleLocale() === "en" ? rootCopy[text] || t(text) : text;
  const picker = state.sessionWorkspacePicker;
  let returnFocus = null;
  let savingRoot = false;

  function hideRootForm() {
    if (!elements.rootForm) return;
    elements.rootForm.hidden = true;
    elements.dialog.classList.remove("adding-root");
    elements.rootPath.value = "";
    elements.rootError.textContent = "";
  }

  async function addRoot(event) {
    event.preventDefault();
    if (savingRoot || picker.loading || isCreateLoading() || !picker.open) return;
    // 目录名可包含首尾空格，授权路径必须原样交给服务器验证。
    const rootPath = elements.rootPath.value;
    if (!rootPath) { elements.rootPath.reportValidity(); return; }
    savingRoot = true;
    elements.rootError.textContent = "";
    render();
    try {
      const result = await requestJson("/filesystem/roots", {
        method: "POST", body: JSON.stringify({ path: rootPath }),
      });
      if (!Array.isArray(result.roots) || !result.path || !result.roots.includes(result.path)) {
        throw new Error(rootText("授权目录响应无效，请刷新后重试"));
      }
      picker.roots = [...new Set(result.roots)];
      picker.defaultRoot = result.defaultRoot || picker.roots[0] || "";
      hideRootForm();
      await loadDirectory(result.path);
    } catch (error) {
      elements.rootError.textContent = error instanceof Error ? error.message : rootText("添加根目录失败");
    } finally {
      savingRoot = false;
      render();
      if (elements.rootForm.hidden) elements.rootSelect.focus({ preventScroll: true });
    }
  }

  function renderRootOptions() {
    const currentRoot = selectWorkspacePickerRoot(picker.path, picker.roots);
    elements.rootSelect.replaceChildren();
    if (picker.roots.length === 0) {
      const option = createElement("option", "", t("没有授权根目录"));
      option.value = "";
      elements.rootSelect.append(option);
    } else {
      for (const root of picker.roots) {
        const option = createElement("option", "", root);
        option.value = root;
        option.selected = root === currentRoot;
        elements.rootSelect.append(option);
      }
    }
    elements.rootSelect.value = currentRoot || picker.roots[0] || "";
    refreshSelect(elements.rootSelect);
  }

  function renderList() {
    elements.list.replaceChildren();
    if (picker.loading) {
      elements.list.append(createElement("div", "session-workspace-picker-empty", t("正在读取目录")));
      return;
    }
    if (picker.error) {
      elements.list.append(createElement("div", "session-workspace-picker-empty", t("无法读取当前目录")));
      return;
    }
    if (picker.entries.length === 0) {
      elements.list.append(createElement("div", "session-workspace-picker-empty", t("当前目录没有子目录")));
      return;
    }
    for (const entry of picker.entries) {
      const button = createElement("button", "session-workspace-picker-row");
      button.type = "button";
      button.disabled = savingRoot || isCreateLoading();
      button.dataset.workspacePath = entry.path || "";
      button.setAttribute("role", "option");
      button.append(
        createElement("span", "session-workspace-picker-folder"),
        createElement("span", "session-workspace-picker-name", entry.name || entry.path || t("未命名目录")),
        createElement("span", "session-workspace-picker-arrow", "›"),
      );
      elements.list.append(button);
    }
  }

  function render() {
    const open = Boolean(picker.open);
    const createLoading = Boolean(isCreateLoading() || savingRoot);
    if (elements.rootAdd) {
      elements.rootAdd.textContent = rootText("添加根目录");
      elements.rootSave.textContent = rootText("授权并添加");
      elements.rootCancel.textContent = t("取消");
      elements.rootPath.placeholder = rootText("输入 Gateway 所在机器的绝对路径");
      document.getElementById("sessionWorkspaceRootPathLabel").textContent = rootText("根目录路径");
      document.getElementById("sessionWorkspaceRootHint").textContent = rootText("添加后，已连接的客户端可访问此目录及其子目录。请选择存放项目的目录。");
      elements.rootAdd.disabled = createLoading || picker.loading;
      elements.rootSave.disabled = createLoading || picker.loading;
      elements.rootPath.disabled = savingRoot;
      elements.rootCancel.disabled = savingRoot;
      elements.rootForm.setAttribute("aria-busy", savingRoot ? "true" : "false");
    }
    elements.dialog.classList.toggle("hidden", !open);
    elements.dialog.setAttribute("aria-hidden", open ? "false" : "true");
    elements.openButton.disabled = createLoading;
    elements.pathLabel.textContent = picker.path || t("请选择授权根目录");
    elements.pathLabel.title = picker.path || "";
    elements.upButton.disabled = picker.loading || !picker.parentPath || createLoading;
    elements.refreshButton.disabled = picker.loading || !picker.path || createLoading;
    elements.selectButton.disabled = picker.loading || Boolean(picker.error) || !picker.path || createLoading;
    elements.cancelButton.disabled = createLoading;
    elements.closeButton.disabled = createLoading;
    elements.rootSelect.disabled = picker.loading || picker.roots.length === 0 || createLoading;
    renderRootOptions();
    renderList();

    if (picker.error) {
      elements.status.textContent = picker.error;
      elements.status.classList.add("error");
    } else if (picker.truncated) {
      elements.status.textContent = tf(
        "仅显示前 {count} 个子目录，请进入更具体的目录或手工输入路径。",
        { count: picker.limit || DEFAULT_DIRECTORY_LIMIT },
      );
      elements.status.classList.remove("error");
    } else {
      elements.status.textContent = picker.loading
        ? t("正在加载")
        : tf("{count} 个子目录", { count: picker.entries.length });
      elements.status.classList.remove("error");
    }
  }

  async function loadDirectory(path) {
    if (!picker.open || !path) return;
    const requestId = picker.requestId + 1;
    picker.requestId = requestId;
    picker.loading = true;
    picker.error = "";
    picker.path = path;
    picker.entries = [];
    picker.truncated = false;
    render();
    try {
      const listing = await requestJson(
        `/filesystem/list?path=${encodeURIComponent(path)}&directoriesOnly=1`,
      );
      if (!picker.open || picker.requestId !== requestId) return;
      picker.path = listing.path || path;
      picker.parentPath = listing.parentPath ?? null;
      picker.entries = Array.isArray(listing.entries)
        ? listing.entries.filter((entry) => entry?.type === "directory")
        : [];
      picker.truncated = Boolean(listing.truncated);
      picker.limit = Number(listing.limit) || DEFAULT_DIRECTORY_LIMIT;
    } catch (error) {
      if (!picker.open || picker.requestId !== requestId) return;
      picker.parentPath = null;
      picker.entries = [];
      picker.error = error instanceof Error ? error.message : t("加载目录失败");
    } finally {
      if (picker.open && picker.requestId === requestId) {
        picker.loading = false;
        render();
      }
    }
  }

  async function open() {
    if (isCreateLoading() || savingRoot || picker.open) return;
    returnFocus = document.activeElement;
    picker.open = true;
    picker.loading = true;
    picker.error = "";
    picker.entries = [];
    picker.truncated = false;
    const requestId = picker.requestId + 1;
    picker.requestId = requestId;
    render();
    try {
      const result = await requestJson("/filesystem/roots");
      if (!picker.open || picker.requestId !== requestId) return;
      picker.roots = Array.isArray(result.roots)
        ? [...new Set(result.roots.map((root) => String(root || "")).filter(Boolean))]
        : [];
      picker.defaultRoot = String(result.defaultRoot || "");
      if (picker.roots.length === 0) {
        picker.loading = false;
        picker.error = t("Gateway 尚未配置授权目录。");
        render();
        return;
      }
      const startPath = selectWorkspacePickerStartPath(
        elements.workspaceInput.value,
        picker.roots,
        picker.defaultRoot,
      );
      picker.loading = false;
      await loadDirectory(startPath);
    } catch (error) {
      if (!picker.open || picker.requestId !== requestId) return;
      picker.loading = false;
      picker.error = error instanceof Error ? error.message : t("加载授权目录失败");
      render();
    }
  }

  function close(restoreFocus = true) {
    if (!picker.open || isCreateLoading() || savingRoot) return;
    hideRootForm();
    picker.open = false;
    picker.loading = false;
    picker.requestId += 1;
    picker.error = "";
    render();
    if (restoreFocus) {
      const focusTarget = returnFocus instanceof HTMLElement
        ? returnFocus
        : elements.openButton;
      requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
    }
  }

  function selectCurrentDirectory() {
    if (!picker.path || picker.loading || picker.error || isCreateLoading() || savingRoot) return;
    elements.workspaceInput.value = picker.path;
    elements.workspaceInput.dispatchEvent(new Event("input", { bubbles: true }));
    elements.workspaceInput.dispatchEvent(new Event("change", { bubbles: true }));
    close(false);
    requestAnimationFrame(() => elements.workspaceInput.focus({ preventScroll: true }));
  }

  elements.rootAdd?.addEventListener("click", () => {
    if (savingRoot || picker.loading || isCreateLoading()) return;
    elements.rootForm.hidden = false;
    elements.dialog.classList.add("adding-root");
    elements.rootError.textContent = "";
    elements.rootPath.focus({ preventScroll: true });
  });
  elements.rootCancel?.addEventListener("click", () => {
    if (savingRoot) return;
    hideRootForm();
    elements.rootAdd.focus({ preventScroll: true });
  });
  elements.rootForm?.addEventListener("submit", (event) => void addRoot(event));
  elements.rootForm?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (!savingRoot) { hideRootForm(); elements.rootAdd.focus({ preventScroll: true }); }
  });
  elements.openButton.addEventListener("click", () => void open());
  elements.closeButton.addEventListener("click", () => close());
  elements.cancelButton.addEventListener("click", () => close());
  elements.dialog.addEventListener("click", (event) => {
    if (event.target === elements.dialog) close();
  });
  elements.rootSelect.addEventListener("change", () => {
    if (savingRoot || isCreateLoading()) return;
    void loadDirectory(elements.rootSelect.value);
  });
  elements.upButton.addEventListener("click", () => {
    if (picker.parentPath) void loadDirectory(picker.parentPath);
  });
  elements.refreshButton.addEventListener("click", () => {
    if (picker.path) void loadDirectory(picker.path);
  });
  elements.selectButton.addEventListener("click", selectCurrentDirectory);
  elements.list.addEventListener("click", (event) => {
    // 授权保存期间冻结导航，避免旧目录响应覆盖新根目录。
    if (savingRoot || isCreateLoading()) return;
    const button = event.target instanceof Element
      ? event.target.closest("[data-workspace-path]")
      : null;
    if (button?.dataset.workspacePath) {
      void loadDirectory(button.dataset.workspacePath);
    }
  });

  render();
  return {
    open,
    close,
    render,
    isOpen: () => Boolean(picker.open),
  };
}
import { t, tf, getConsoleLocale } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
