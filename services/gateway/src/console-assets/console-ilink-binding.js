import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export function createConsoleIlinkBindingController({ requestJson, notify, reloadChannels, elements,
  presentation, errorMessage, documentRef, windowRef }) {
  let generation = 0, timer = 0, binding = null, targetId, creating = false, polling = false;
  const cancelRemote = (id) => id && requestJson(`/notification-channels/ilink/qr/${encodeURIComponent(id)}`,
    { method: "DELETE" }).catch(() => {});
  function clearTimer() { windowRef.clearTimeout(timer); timer = 0; }
  function clearImage() {
    elements.bindingImage.hidden = true; elements.bindingImage.removeAttribute("src");
    elements.bindingLink.hidden = true; elements.bindingLink.removeAttribute("href");
  }
  function stop(cancel = true) {
    generation++; clearTimer();
    if (cancel) void cancelRemote(binding?.id);
    binding = null; targetId = undefined; creating = false; polling = false;
    elements.bindingPanel.classList.add("hidden"); clearImage();
  }
  function expired() {
    clearTimer(); clearImage(); elements.bindingStatus.textContent = t("二维码已过期，请刷新后扫码。");
  }
  async function poll(version) {
    if (!binding || version !== generation || polling || documentRef.hidden) return;
    if (Date.now() >= binding.expiresAt) { expired(); return; }
    polling = true;
    let again = true;
    try {
      const result = await requestJson(`/notification-channels/ilink/qr/${encodeURIComponent(binding.id)}`);
      if (version !== generation) return;
      if (result.status === "confirmed") {
        stop(false);
        notify(t(result.channel?.enabled === false ? "微信账号已更新，渠道仍为停用状态。"
          : "扫码已完成。请先在微信中给机器人发一条消息，再检查连接并测试发送。"), "ok");
        await reloadChannels(); return;
      }
      if (result.status === "expired") { expired(); again = false; }
      else elements.bindingStatus.textContent = t(["scaned", "scaned_but_redirect"].includes(result.status)
        ? "已扫码，请在微信中确认" : "等待扫码");
    } catch (error) {
      if (version !== generation) return;
      const code = error instanceof Error ? error.message : "";
      elements.bindingStatus.textContent = errorMessage(code) || t("连接状态获取失败，正在重试。");
      if (/ilink_(binding_(expired|not_found|cancelled|account_mismatch)|channel_changed)/.test(code)) {
        clearImage(); again = false;
      }
    } finally {
      if (version === generation) {
        polling = false;
        if (again && binding && !documentRef.hidden) timer = windowRef.setTimeout(() => void poll(version), 2_000);
      }
    }
  }
  async function start(channelId, button) {
    if (creating) return;
    stop(); targetId = channelId; creating = true;
    const version = generation;
    if (button) button.disabled = true;
    elements.bindingRefresh.disabled = true;
    elements.bindingPanel.classList.remove("hidden");
    elements.bindingTitle.textContent = t(channelId ? "重新连接微信" : "连接微信通知");
    elements.bindingStatus.textContent = t("正在获取二维码…");
    try {
      const response = await requestJson("/notification-channels/ilink/qr", {
        method: "POST", body: JSON.stringify(channelId ? { channelId } : {}),
      });
      // 关闭、离开页面或切换空间后的迟到二维码立即作废，不能重新打开旧面板。
      if (version !== generation) { void cancelRemote(response.bindingId); return; }
      binding = { id: response.bindingId, expiresAt: Date.parse(response.expiresAt) || Date.now() + 300_000 };
      const qr = presentation(response);
      if (qr.imageSrc) { elements.bindingImage.src = qr.imageSrc; elements.bindingImage.hidden = false; }
      if (qr.linkHref) { elements.bindingLink.href = qr.linkHref; elements.bindingLink.hidden = false; }
      elements.bindingStatus.textContent = t("等待扫码");
      elements.bindingCancel.focus();
      void poll(version);
    } catch (error) {
      if (version === generation) elements.bindingStatus.textContent = errorMessage(error?.message) || t("二维码获取失败，请重试。");
    } finally {
      if (button?.isConnected) button.disabled = false;
      if (version === generation) { creating = false; elements.bindingRefresh.disabled = false; }
    }
  }
  elements.bindingCancel.addEventListener("click", () => stop());
  elements.bindingRefresh.addEventListener("click", () => void start(targetId));
  documentRef.addEventListener("visibilitychange", () => {
    clearTimer(); if (!documentRef.hidden && binding) void poll(generation);
  });
  return { start, stop };
}
