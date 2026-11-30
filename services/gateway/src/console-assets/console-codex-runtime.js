const RUNTIME_SOURCE_LABELS = {
  managed: "Gateway 托管",
  bundled: "内置",
  system: "本机已装",
  env: "自定义路径",
  none: "未安装",
};

function runtimeIdForProvider(providerType) {
  if (providerType === "codex" || providerType === "openai-compatible") return "codex";
  if (providerType === "claude-code") return "claude-code";
  if (providerType === "pi-agent") return "pi-agent";
  if (providerType === "antigravity") return "antigravity";
  if (providerType === "deveco-code") return "deveco-code";
  return "";
}

/**
 * 在 Provider 卡片顶部展示统一运行时状态：
 * 显示当前 CLI/SDK 版本与来源，支持一键按需安装、检查更新与免重启更新。
 */
export function createCodexRuntimeBanner({ providerType = "codex", requestJson, el, t, onInstalled } = {}) {
  const runtimeId = runtimeIdForProvider(providerType);
  const box = el("div", "provider-runtime-banner hidden");
  if (!runtimeId) return box;

  const text = el("span", "provider-runtime-banner-text", "");
  const actions = el("div", "provider-runtime-banner-actions");
  const checkBtn = el("button", "ghost-button provider-runtime-check-btn hidden", t("检查更新"));
  checkBtn.type = "button";
  const primaryBtn = el("button", "primary-button provider-runtime-install-btn hidden", "");
  primaryBtn.type = "button";
  actions.append(checkBtn, primaryBtn);
  box.append(text, actions);

  let busy = false;
  let currentRuntime = null;

  function render(runtime) {
    currentRuntime = runtime;
    if (!runtime) {
      box.classList.toggle("hidden", true);
      return;
    }
    box.classList.toggle("hidden", false);
    box.classList.toggle("is-installed", Boolean(runtime.installed));
    const sourceLabel = t(RUNTIME_SOURCE_LABELS[runtime.source] || runtime.source || "");
    const versionText = runtime.version ? `v${runtime.version}` : t("版本未知");

    if (!runtime.installed) {
      text.textContent = runtime.note
        ? `${runtime.label} · ${t("未安装")}（${runtime.note}）`
        : `${runtime.label} · ${t("未安装，按需一键启用（免重启 Gateway）")}`;
      checkBtn.classList.toggle("hidden", true);
      primaryBtn.classList.toggle("hidden", false);
      primaryBtn.disabled = busy || Boolean(runtime.installing);
      primaryBtn.textContent = (busy || runtime.installing) ? t("正在安装…") : t("一键安装");
      return;
    }

    const hasUpdate = Boolean(runtime.latestVersion && runtime.version && runtime.latestVersion !== runtime.version);
    text.textContent = hasUpdate
      ? `${runtime.label} ${versionText}（${sourceLabel}） · ${t("发现新版本")} v${runtime.latestVersion}`
      : `${runtime.label} ${versionText}（${sourceLabel}）`;

    if (runtime.id === "deveco-code") {
      // DevEco Code 随 DevEco Code 分发，仅展示版本与来源，不提供安装/更新操作。
      text.textContent = runtime.installed
        ? `${runtime.label} ${versionText}（${sourceLabel}）`
        : `${runtime.label} · ${t("未安装")}（${runtime.note || t("请在本机安装 DevEco Code 后重试")}）`;
      checkBtn.classList.toggle("hidden", true);
      primaryBtn.classList.toggle("hidden", true);
      return;
    }

    if (runtime.id === "antigravity") {
      checkBtn.classList.toggle("hidden", true);
      primaryBtn.classList.toggle("hidden", false);
      primaryBtn.disabled = busy || Boolean(runtime.installing);
      primaryBtn.textContent = (busy || runtime.installing) ? t("正在更新…") : t("更新 CLI");
      return;
    }

    checkBtn.classList.toggle("hidden", hasUpdate || !runtime.canUpdate);
    checkBtn.disabled = busy;
    primaryBtn.classList.toggle("hidden", !hasUpdate);
    primaryBtn.disabled = busy || Boolean(runtime.installing);
    primaryBtn.textContent = (busy || runtime.installing)
      ? t("正在更新…")
      : `${t("更新到")} v${runtime.latestVersion || ""}`;
  }

  async function refresh(checkUpdate = false) {
    if (typeof requestJson !== "function") return;
    try {
      const response = await requestJson(`/runtimes/${runtimeId}${checkUpdate ? "?checkUpdate=1" : ""}`);
      render(response?.runtime || null);
    } catch {
      box.classList.toggle("hidden", true);
    }
  }

  checkBtn.addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    checkBtn.disabled = true;
    checkBtn.textContent = t("检查中…");
    try {
      await refresh(true);
    } finally {
      busy = false;
      checkBtn.disabled = false;
      checkBtn.textContent = t("检查更新");
    }
  });

  primaryBtn.addEventListener("click", async () => {
    if (busy || typeof requestJson !== "function" || !currentRuntime) return;
    const action = currentRuntime.installed ? "update" : "install";
    busy = true;
    primaryBtn.disabled = true;
    primaryBtn.textContent = action === "update" ? t("正在更新…") : t("正在安装…");
    text.textContent = action === "update"
      ? `${currentRuntime.label} · ${t("正在后台更新，完成后自动生效…")}`
      : `${currentRuntime.label} · ${t("正在下载并启用，完成后自动生效…")}`;
    try {
      const result = await requestJson(`/runtimes/${runtimeId}/${action}`, { method: "POST", body: {} });
      render(result?.runtime || currentRuntime);
      if (result?.runtime?.installed && typeof onInstalled === "function") {
        await onInstalled(result.runtime);
      }
    } catch (error) {
      text.textContent = error instanceof Error && error.message
        ? error.message
        : t("操作失败，请检查网络连接后重试。");
    } finally {
      busy = false;
      if (currentRuntime) render(currentRuntime);
    }
  });

  void refresh(false);
  return box;
}
