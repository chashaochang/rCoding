export function createOfficialCodexAccountPanel({ provider, requestJson, el, t }) {
  const panel = el("section", "api-config-form");
  const status = el("p", "", t("使用 ChatGPT 账号登录官方 Codex，无需填写 API Key。"));
  const code = el("p", "");
  const link = el("a", "ghost-button", t("打开授权页面"));
  link.target = "_blank"; link.rel = "noopener noreferrer"; link.hidden = true;
  const actions = el("div", "api-config-actions");
  const login = el("button", "ghost-button", t("登录官方账号"));
  const refresh = el("button", "ghost-button", t("刷新账号状态"));
  const cancel = el("button", "ghost-button", t("取消授权"));
  const logout = el("button", "ghost-button", t("退出官方账号"));
  for (const button of [login, refresh, cancel, logout]) button.type = "button";
  cancel.hidden = logout.hidden = true;
  const endpoint = `/providers/${encodeURIComponent(provider.id)}/codex-account`;
  const disabled = provider.enabled === false;
  let loginId = null;
  let timer;
  let reading = false;
  let loggedIn = false;
  let busy = false;
  const errorMessage = (error, fallback) => {
    const raw = error instanceof Error ? String(error.message || "").trim() : "";
    return raw ? t(raw) : t(fallback);
  };
  const setBusy = (value) => {
    busy = value; login.disabled = value || disabled || Boolean(loginId);
    cancel.disabled = logout.disabled = refresh.disabled = value;
  };
  if (disabled) setBusy(false);
  const clearLogin = () => {
    clearInterval(timer); timer = null; loginId = null;
    link.hidden = cancel.hidden = true; code.textContent = "";
    setBusy(false);
  };
  async function readAccount() {
    if (reading) return;
    reading = true;
    try {
      const account = await requestJson(endpoint);
      loggedIn = account.loggedIn === true;
      status.textContent = loggedIn ? `${t("官方账号已登录")}${account.email ? ` · ${account.email}` : ""}` : t("尚未登录官方账号");
      login.hidden = loggedIn; logout.hidden = !loggedIn;
      if (loggedIn) clearLogin();
    } catch (error) {
      if (!timer) {
        status.textContent = disabled
          ? t("官方 Codex 未启用，请先开启上方开关后再登录。")
          : errorMessage(error, "暂时无法读取账号状态，请重试。");
      }
    }
    finally { reading = false; }
  }
  login.addEventListener("click", async () => {
    if (busy || disabled || loginId) return;
    setBusy(true);
    try {
      const result = await requestJson(`${endpoint}/login`, { method: "POST", body: "{}" });
      const url = new URL(result.verificationUrl);
      if (url.protocol !== "https:" || url.hostname !== "auth.openai.com" || !result.userCode) throw new Error("invalid_login_response");
      loginId = result.loginId; code.textContent = `${t("授权码")}：${result.userCode}`;
      link.href = url.href; link.hidden = cancel.hidden = false;
      status.textContent = t("打开授权页面并输入授权码，完成后此处会自动更新。");
      const deadline = Date.now() + 10 * 60 * 1000;
      timer = setInterval(() => {
        if (!panel.isConnected || Date.now() > deadline) {
          clearLogin(); if (panel.isConnected) status.textContent = t("授权已超时，请重新登录。");
          return;
        }
        void readAccount();
      }, 3000);
    } catch (error) { status.textContent = errorMessage(error, "无法发起官方登录，请确认没有正在执行的任务后重试。"); }
    finally { setBusy(false); }
  });
  refresh.addEventListener("click", () => { void readAccount(); });
  cancel.addEventListener("click", async () => {
    if (!loginId || busy) return;
    setBusy(true);
    try { await requestJson(`${endpoint}/cancel`, { method: "POST", body: JSON.stringify({ loginId }) }); clearLogin(); }
    catch (error) { status.textContent = errorMessage(error, "取消授权失败，请稍后重试。"); }
    finally { setBusy(false); }
  });
  logout.addEventListener("click", async () => {
    if (busy || !loggedIn || !window.confirm(t("退出官方 Codex 账号？"))) return;
    setBusy(true);
    try { await requestJson(`${endpoint}/logout`, { method: "POST", body: "{}" }); await readAccount(); }
    catch (error) { status.textContent = errorMessage(error, "退出失败，请结束当前任务后重试。"); }
    finally { setBusy(false); }
  });
  actions.append(login, refresh, cancel, logout); panel.append(status, code, link, actions);
  void readAccount();
  return panel;
}
