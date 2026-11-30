export function createAntigravityAccountPanel({ provider, requestJson, el, t }) {
  const panel = el("section", "api-config-form");
  const status = el("p", "", t("使用 Google 账号登录 Antigravity CLI。"));
  const hint = el("p", "");
  hint.hidden = true;
  const link = el("a", "ghost-button", t("打开授权页面"));
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.hidden = true;

  const codeRow = el("div", "api-config-actions");
  const codeInput = el("input", "");
  codeInput.type = "text";
  codeInput.autocomplete = "off";
  codeInput.placeholder = t("粘贴授权码或授权落地页链接");
  const submit = el("button", "ghost-button", t("提交授权码"));
  submit.type = "button";
  codeRow.append(codeInput, submit);
  codeRow.hidden = true;

  const labelRow = el("div", "api-config-actions");
  const labelInput = el("input", "");
  labelInput.type = "text";
  labelInput.autocomplete = "off";
  labelInput.maxLength = 64;
  labelInput.placeholder = t("可选：当前账号备注（如个人号/工作号）");
  const saveLabel = el("button", "ghost-button", t("保存备注"));
  saveLabel.type = "button";
  labelRow.append(labelInput, saveLabel);
  labelRow.hidden = true;

  const actions = el("div", "api-config-actions");
  const login = el("button", "ghost-button", t("登录 Google 账号"));
  const refresh = el("button", "ghost-button", t("刷新账号状态"));
  const cancel = el("button", "ghost-button", t("取消授权"));
  const logout = el("button", "ghost-button", t("退出账号"));
  for (const button of [login, refresh, cancel, logout]) button.type = "button";
  cancel.hidden = logout.hidden = true;

  const endpoint = `/providers/${encodeURIComponent(provider.id)}/antigravity-account`;
  const disabled = provider.enabled === false;
  let loginId = null;
  let reading = false;
  let installed = true;
  let loggedIn = false;
  let busy = false;
  let currentTierName = "";
  let currentVersion = "";

  const errorMessage = (error, fallback) => {
    const raw = error instanceof Error ? String(error.message || "").trim() : "";
    return raw ? t(raw) : t(fallback);
  };

  const formatSignedInStatus = () => [
    t("Antigravity 账号已登录"),
    currentTierName,
    currentVersion ? `v${currentVersion}` : "",
  ].filter(Boolean).join(" · ");

  const syncButtons = () => {
    const hasPending = Boolean(loginId);
    login.textContent = loggedIn ? t("切换账号") : t("登录 Google 账号");
    login.hidden = !installed || hasPending;
    logout.hidden = !installed || !loggedIn || hasPending;
    cancel.hidden = !hasPending;
    link.hidden = !hasPending;
    hint.hidden = !hasPending;
    codeRow.hidden = !hasPending;
    labelRow.hidden = !installed || !loggedIn || hasPending;
    login.disabled = busy || disabled || !installed || hasPending;
    submit.disabled = busy || disabled || !hasPending;
    cancel.disabled = busy || !hasPending;
    logout.disabled = busy || disabled || !loggedIn;
    refresh.disabled = busy || disabled;
    codeInput.disabled = busy || disabled || !hasPending;
    labelInput.disabled = busy || disabled || !loggedIn || hasPending;
    saveLabel.disabled = busy || disabled || !loggedIn || hasPending;
  };

  const setBusy = (value) => {
    busy = value;
    syncButtons();
  };

  const applyPendingLogin = (pending) => {
    if (!pending || typeof pending.verificationUrl !== "string" || typeof pending.loginId !== "string") {
      loginId = null;
      link.href = "";
      hint.textContent = "";
      codeInput.value = "";
      syncButtons();
      return false;
    }
    let parsed;
    try {
      parsed = new URL(pending.verificationUrl);
    } catch {
      return false;
    }
    if (parsed.protocol !== "https:" || parsed.hostname !== "accounts.google.com") {
      return false;
    }
    loginId = pending.loginId;
    link.href = parsed.href;
    hint.textContent = t("打开授权页面完成 Google 登录后，将页面显示的授权码或完整回调链接粘贴到下方并提交。");
    syncButtons();
    return true;
  };

  async function readAccount(forceRefresh = false) {
    if (reading) return;
    if (disabled) {
      status.textContent = t("Antigravity CLI 未启用，请先开启上方开关后再登录。");
      syncButtons();
      return;
    }
    reading = true;
    try {
      const url = forceRefresh ? `${endpoint}?refresh=1` : endpoint;
      const account = await requestJson(url);
      installed = account.installed !== false;
      loggedIn = account.loggedIn === true;
      currentTierName = typeof account.tierName === "string" ? account.tierName.trim() : "";
      currentVersion = typeof account.version === "string" ? account.version.trim() : "";
      labelInput.value = typeof account.accountLabel === "string" ? account.accountLabel : "";
      if (!installed) {
        status.textContent = t("尚未安装 Antigravity CLI，请先安装后再登录。");
      } else if (loggedIn) {
        status.textContent = formatSignedInStatus();
      } else {
        status.textContent = t("尚未登录 Antigravity 账号");
      }
      if (account.pendingLogin) {
        applyPendingLogin(account.pendingLogin);
      } else if (loginId) {
        applyPendingLogin(null);
      } else {
        syncButtons();
      }
    } catch (error) {
      status.textContent = errorMessage(error, "暂时无法读取账号状态，请重试。");
      syncButtons();
    } finally {
      reading = false;
    }
  }

  login.addEventListener("click", async () => {
    if (busy || disabled || !installed || loginId) return;
    setBusy(true);
    try {
      const result = await requestJson(`${endpoint}/login`, { method: "POST", body: "{}" });
      if (!applyPendingLogin(result)) {
        throw new Error("antigravity_login_failed");
      }
      status.textContent = t("授权链接已生成，请在浏览器完成登录后回填授权码。");
    } catch (error) {
      status.textContent = errorMessage(error, "无法发起授权登录，请确认没有正在执行的任务后重试。");
    } finally {
      setBusy(false);
    }
  });

  submit.addEventListener("click", async () => {
    if (busy || disabled || !loginId) return;
    const code = String(codeInput.value || "").trim();
    if (!code) {
      status.textContent = t("请粘贴完整的授权码或授权落地页链接。");
      return;
    }
    setBusy(true);
    try {
      await requestJson(`${endpoint}/submit`, {
        method: "POST",
        body: JSON.stringify({ loginId, code }),
      });
      applyPendingLogin(null);
      status.textContent = t("Antigravity 账号已登录");
      await readAccount(true);
    } catch (error) {
      const message = errorMessage(error, "授权验证失败，请重新发起授权。");
      applyPendingLogin(null);
      status.textContent = message;
    } finally {
      setBusy(false);
    }
  });

  refresh.addEventListener("click", () => {
    void readAccount(true);
  });

  cancel.addEventListener("click", async () => {
    if (!loginId || busy) return;
    const currentId = loginId;
    setBusy(true);
    try {
      await requestJson(`${endpoint}/cancel`, {
        method: "POST",
        body: JSON.stringify({ loginId: currentId }),
      });
      applyPendingLogin(null);
      status.textContent = loggedIn ? t("Antigravity 账号已登录") : t("已取消授权。");
    } catch (error) {
      status.textContent = errorMessage(error, "取消授权失败，请稍后重试。");
    } finally {
      setBusy(false);
    }
  });

  logout.addEventListener("click", async () => {
    if (busy || !loggedIn || !window.confirm(t("退出当前 Antigravity 账号？"))) return;
    setBusy(true);
    try {
      await requestJson(`${endpoint}/logout`, { method: "POST", body: "{}" });
      applyPendingLogin(null);
      await readAccount(true);
    } catch (error) {
      status.textContent = errorMessage(error, "退出失败，请结束当前任务后重试。");
    } finally {
      setBusy(false);
    }
  });

  saveLabel.addEventListener("click", async () => {
    if (busy || disabled || !loggedIn) return;
    setBusy(true);
    try {
      const result = await requestJson(`${endpoint}/label`, {
        method: "POST",
        body: JSON.stringify({ accountLabel: String(labelInput.value || "").trim() }),
      });
      labelInput.value = typeof result.accountLabel === "string" ? result.accountLabel : "";
      status.textContent = `${formatSignedInStatus()} · ${t("账号备注已保存")}`;
    } catch (error) {
      status.textContent = errorMessage(error, "保存账号备注失败，请重试。");
    } finally {
      setBusy(false);
    }
  });

  actions.append(login, refresh, cancel, logout);
  panel.append(status, hint, link, codeRow, labelRow, actions);
  syncButtons();
  void readAccount(false);
  return panel;
}
