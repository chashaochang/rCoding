import { createConsoleIlinkBindingController } from "./console-ilink-binding.js?v=schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  createConsoleFeishuChannelController,
} from "./console-feishu-channel.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { formatDateTime } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";



export function ilinkErrorMessage(code) {
  const messages = {
    ilink_binding_account_mismatch: "扫码账号与原渠道不一致，请使用原微信账号。",
    ilink_binding_expired: "二维码已过期，请刷新后扫码。",
    ilink_binding_not_found: "二维码已失效，请刷新后扫码。",
    ilink_binding_cancelled: "连接已取消，请重新扫码。",
    ilink_session_expired: "微信登录已失效，请重新扫码连接。",
    ilink_credentials_missing: "微信账号信息不完整，请重新扫码连接。",
    ilink_context_required: "请先在微信中给机器人发一条消息（例如“你好”），然后点击“检查连接”。",
    ilink_context_expired: "微信发送上下文已失效，请在微信中给机器人发一条消息后重试。",
    ilink_rate_limited: "微信发送频率或额度受限，请稍后重试。",
    ilink_message_too_long: "内容超出通知长度限制，请在会话中查看完整结果。",
    ilink_invalid_request: "微信未接受消息参数，请检查渠道配置。",
    ilink_send_in_progress: "该渠道正在发送消息，请稍后重试。",
    ilink_delivery_changed: "通知内容或接收账号已变化，请重新运行任务。",
    ilink_channel_changed: "通知渠道已修改或停用，请检查渠道后重试。",
    ilink_request_timeout: "微信请求超时，请稍后重试。",
    ilink_network_error: "暂时无法访问微信服务，请检查网络后重试。",
    ilink_send_failed: "微信未接受这次发送，请先给机器人发一条新消息后测试；仍失败时可重新扫码连接。",
    notification_channel_disabled: "渠道已停用，请先启用再测试。",
  };
  return messages[code] ? t(messages[code]) : code?.startsWith("ilink_http_error:")
    ? t("暂时无法访问微信服务，请检查网络后重试。") : "";
}

export function notificationChannelPresentation(channel) {
  if (!channel.enabled) return { label: "已停用", tone: "muted", message: "" };
  const deliveryError = channel.type === "ilink" ? channel.lastDeliveryErrorCode : "";
  const message = ilinkErrorMessage(channel.lastErrorCode) || ilinkErrorMessage(deliveryError);
  if (channel.type === "ilink" && channel.status === "connected") {
    // 登录失效等连接问题优先；新收到消息仅表示可以测试，不代表通知已经送达。
    if (channel.lastErrorCode || ["ilink_session_expired", "ilink_credentials_missing"].includes(deliveryError)) {
      return { label: "需检查", tone: "attention", message };
    }
    if (channel.needsUserMessage === true) {
      return { label: "待发消息", tone: "attention", message: ilinkErrorMessage("ilink_context_required") };
    }
    if (channel.needsUserMessage === false && !channel.lastDeliveryAt && !deliveryError) {
      return { label: "待测试", tone: "attention", message: t("已收到微信消息，请点击“测试发送”，确认微信能收到通知。") };
    }
  }
  if (channel.status === "connected") return deliveryError
    ? { label: "发送失败", tone: "attention", message }
    : { label: "已连接", tone: "ok", message: "" };
  return { label: channel.status === "pending" ? "连接中" : "需检查", tone: "attention", message };
}

const ICONS = {
  delete: '<path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="m19 6-1 15H6L5 6"></path><path d="M10 11v5"></path><path d="M14 11v5"></path>',
  test: '<path d="M9 3h6"></path><path d="M10 9 6 20h12L14 9"></path><path d="M8.5 15h7"></path>',
  enable: '<path d="M12 2v10"></path><path d="M6.2 5.8a8 8 0 1 0 11.6 0"></path>',
  settings: '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"></path><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"></path>',
};

function stringValue(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function buildIlinkQrPresentation({ qrSvg = "", scanContent = "" } = {}) {
  const normalizedSvg = stringValue(qrSvg);
  const normalizedScanContent = stringValue(scanContent);
  return {
    imageSrc: /^<svg(?:\s|>)/i.test(normalizedSvg)
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(normalizedSvg)}`
      : "",
    linkHref: /^https:\/\//i.test(normalizedScanContent)
      ? normalizedScanContent
      : "",
  };
}

function createElement(documentRef, tagName, className = "", content = "") {
  const node = documentRef.createElement(tagName);
  if (className) node.className = className;
  if (content !== "") node.textContent = content;
  return node;
}

function icon(documentRef, name) {
  const node = documentRef.createElementNS("http://www.w3.org/2000/svg", "svg");
  node.setAttribute("viewBox", "0 0 24 24");
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = ICONS[name] || ICONS.settings;
  return node;
}

function actionButton(documentRef, label, action, id, iconName, tone = "icon-button") {
  const button = createElement(
    documentRef,
    "button",
    `${tone} notification-channel-action-button`,
  );
  button.type = "button";
  button.title = t(label);
  button.setAttribute("aria-label", t(label));
  button.dataset.channelAction = action;
  button.dataset.channelId = id;
  button.append(icon(documentRef, iconName));
  return button;
}

function statusPill(documentRef, presentation) {
  return createElement(
    documentRef,
    "span",
    `status-pill ${presentation[1]}`,
    t(presentation[0]),
  );
}

export function createConsoleNotificationChannelsController({
  requestJson,
  notify = () => {},
  documentRef = document,
  windowRef = window,
  confirmAction = async () => false,
}) {
  const byId = (id) => documentRef.getElementById(id);
  const elements = {
    summary: byId("gatewayChannelSummary"),
    list: byId("gatewayChannelList"),
    bindButton: byId("gatewayIlinkBindButton"),
    feishuButton: byId("gatewayFeishuManageButton"),
    bindingPanel: byId("gatewayIlinkBindingPanel"),
    bindingImage: byId("gatewayIlinkQrImage"),
    bindingStatus: byId("gatewayIlinkBindingStatus"),
    bindingTitle: byId("gatewayIlinkBindingTitle"),
    bindingRefresh: byId("gatewayIlinkBindingRefresh"),
    bindingLink: byId("gatewayIlinkQrLink"),
    bindingCancel: byId("gatewayIlinkBindingCancel"),
  };
  const state = {
    channels: [],
    loading: false,
    actionLocks: new Set(),
    requestId: 0,
  };

  const bindingController = createConsoleIlinkBindingController({ requestJson, notify,
    reloadChannels: () => loadChannels(), elements, presentation: buildIlinkQrPresentation,
    errorMessage: ilinkErrorMessage, documentRef, windowRef });

  const feishuController = createConsoleFeishuChannelController({
    requestJson,
    notify,
    getChannels: () => state.channels,
    reloadChannels: () => loadChannels(),
    documentRef,
    windowRef,
    confirmAction,
  });

  async function withActionLock(key, button, action) {
    if (state.actionLocks.has(key)) return undefined;
    state.actionLocks.add(key);
    if (button) button.disabled = true;
    try {
      return await action();
    } finally {
      state.actionLocks.delete(key);
      if (button?.isConnected) button.disabled = false;
    }
  }

  function renderChannels() {
    const focused = elements.list.contains(documentRef.activeElement) ? documentRef.activeElement?.closest("[data-channel-action]") : null;
    const focusedChannel = focused?.dataset.channelId, focusedAction = focused?.dataset.channelAction;
    elements.list.replaceChildren();
    if (state.loading && !state.channels.length) {
      elements.list.append(createElement(
        documentRef,
        "div",
        "notification-channel-empty",
        t("正在加载通知渠道…"),
      ));
    } else if (!state.channels.length) {
      elements.list.append(createElement(
        documentRef,
        "div",
        "notification-channel-empty",
        t("还没有通知渠道"),
      ));
    } else {
      for (const channel of state.channels) {
        const row = createElement(documentRef, "article", "notification-channel-row");
        const main = createElement(documentRef, "div", "notification-channel-main");
        const isFeishu = channel.type === "feishu";
        main.append(
          createElement(
            documentRef,
            "strong",
            "",
            channel.name || (isFeishu ? t("飞书") : t("微信通知")),
          ),
          createElement(
            documentRef,
            "span",
            "",
            isFeishu
              ? channel.feishu?.botName || channel.feishu?.appIdMasked || t("应用已配置")
              : channel.accountIdMasked || t("账号已连接"),
          ),
        );
        const presentation = notificationChannelPresentation(channel);
        const status = [presentation.label, presentation.tone];
        if (presentation.message) main.append(createElement(documentRef, "span", "notification-channel-error", presentation.message));
        const actions = createElement(
          documentRef,
          "div",
          "notification-channel-actions",
        );
        const maintenance = createElement(documentRef, "details", "notification-channel-maintenance");
        maintenance.append(createElement(documentRef, "summary", "", t("维护")));
        const addAction = (host, label, action, iconName, tone = "ghost-button") => {
          const button = actionButton(documentRef, label, action, channel.id, iconName, tone);
          button.append(createElement(documentRef, "span", "", t(label))); host.append(button); return button;
        };
        const expired = channel.type === "ilink" && (channel.status === "error"
          || [channel.lastErrorCode, channel.lastDeliveryErrorCode].some((code) => ["ilink_session_expired", "ilink_credentials_missing"].includes(code)));
        const needsMessage = presentation.label === "待发消息";
        if (!channel.enabled) addAction(actions, "启用", "enable", "enable", "primary-button");
        else if (expired) addAction(actions, "重新扫码", "reconnect", "settings", "primary-button");
        else {
          if (isFeishu) addAction(actions, "管理", "manage", "settings");
          addAction(actions, needsMessage ? "检查连接" : "测试发送", needsMessage ? "check" : "test", "test",
            presentation.tone === "attention" ? "primary-button" : "ghost-button");
        }
        if (channel.type === "ilink" && !expired) addAction(maintenance, "重新扫码", "reconnect", "settings");
        if (channel.enabled) addAction(maintenance, "停用", "disable", "enable");
        addAction(maintenance, "删除", "delete", "delete", "ghost-button danger-text");
        actions.append(maintenance);
        for (const button of actions.querySelectorAll("button")) {
          button.disabled ||= state.actionLocks.has(`${button.dataset.channelAction}:${channel.id}`);
        }
        row.append(
          createElement(
            documentRef,
            "span",
            "notification-channel-type",
            isFeishu ? t("飞书") : channel.type === "ilink" ? t("微信 iLink") : channel.type,
          ),
          main,
          statusPill(documentRef, status),
          createElement(
            documentRef,
            "span",
            "notification-channel-time",
            formatDateTime(channel.lastConnectedAt),
          ),
          actions,
        );
        elements.list.append(row);
      }
    }
    elements.summary.textContent = tf("{count} 个渠道", { count: state.channels.length });
    if (focusedChannel) {
      const buttons = [...elements.list.querySelectorAll("[data-channel-action]")];
      const target = buttons.find((button) => button.dataset.channelId === focusedChannel
        && button.dataset.channelAction === focusedAction)
        || buttons.find((button) => button.dataset.channelId === focusedChannel && button.dataset.channelAction === "test");
      if (target && !target.disabled) target.focus({ preventScroll: true });
    }
  }

  async function loadChannels() {
    const requestId = ++state.requestId;
    state.loading = true;
    renderChannels();
    try {
      const response = await requestJson("/notification-channels");
      if (requestId === state.requestId) {
        state.channels = Array.isArray(response.channels) ? response.channels : [];
        return true;
      }
    } catch (error) {
      if (requestId === state.requestId) {
        notify(error instanceof Error ? error.message : t("通知渠道加载失败"), "risk");
      }
    } finally {
      if (requestId === state.requestId) {
        state.loading = false;
        renderChannels();
      }
    }
    return false;
  }

  async function runChannelAction(button, channelId, action) {
    if (action === "reconnect") {
      await bindingController.start(channelId, button);
      return;
    }
    if (action === "manage") {
      await feishuController.open(channelId);
      return;
    }
    await withActionLock(`${action}:${channelId}`, button, async () => {
      if (action === "check") {
        if (!await loadChannels()) return;
        const channel = state.channels.find((item) => item.id === channelId);
        if (!channel) return;
        const presentation = notificationChannelPresentation(channel);
        if (presentation.label === "待发消息") {
          notify(t("暂未收到微信消息，请确认已给当前机器人发消息，稍后再检查。"), "attention");
        } else if (channel.needsUserMessage === false && ["待测试", "已连接", "发送失败"].includes(presentation.label)) {
          notify(t("已收到微信消息，可以测试发送。"), "ok");
        } else {
          notify(presentation.message || t(presentation.label), "attention");
        }
        return;
      }
      if (action === "delete") {
        const channel = state.channels.find((item) => item.id === channelId);
        const confirmed = await confirmAction({
          title: t("删除通知渠道"),
          message: `${channel?.name || channelId}\n${channel?.accountIdMasked || channel?.feishu?.appIdMasked || channelId}\n\n${t("删除后将停止通过该渠道发送通知。")}`,
          confirmLabel: t("确认删除"),
          cancelLabel: t("取消"),
          tone: "danger",
        });
        if (!confirmed) return;
        await requestJson(`/notification-channels/${encodeURIComponent(channelId)}`, {
          method: "DELETE",
        });
        notify(t("通知渠道已删除"), "ok");
      } else {
        const response = await requestJson(
          `/notification-channels/${encodeURIComponent(channelId)}/${action}`,
          { method: "POST", body: "{}" },
        );
        if (action === "test" && response.ok === false) {
          throw new Error(response.result?.errorCode || t("测试发送失败"));
        }
        notify(
          action === "test"
            ? t("测试通知已发送")
            : action === "enable"
              ? t("通知渠道已启用")
              : t("通知渠道已停用"),
          "ok",
        );
      }
      await loadChannels();
    }).catch(async (error) => {
      const code = error?.code || (error instanceof Error ? error.message : "");
      const isIlinkTest = action === "test" && state.channels.find((item) => item.id === channelId)?.type === "ilink";
      notify(ilinkErrorMessage(code) || (isIlinkTest
        ? t("测试发送失败，请检查渠道提示；先在微信给机器人发一条消息后再试。")
        : code || t("渠道操作失败")), "risk");
      // 投递失败也刷新，不能让旧的“已连接”掩盖刚发生的失败。
      await loadChannels();
    }).finally(() => {
      // 列表读取会替换按钮；释放锁后同步新按钮，避免手动检查失败后无法继续。
      renderChannels();
      if (button && !button.isConnected && documentRef.activeElement === documentRef.body) {
        const target = [...elements.list.querySelectorAll("[data-channel-action]")].find((item) =>
          item.dataset.channelId === channelId && [action, "test"].includes(item.dataset.channelAction));
        if (target && !target.disabled) target.focus({ preventScroll: true });
      }
    });
  }

  elements.list.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest("[data-channel-action]")
      : null;
    if (!button?.dataset.channelId || !button.dataset.channelAction) return;
    void runChannelAction(
      button,
      button.dataset.channelId,
      button.dataset.channelAction,
    );
  });
  elements.bindButton.addEventListener("click", () => void bindingController.start(undefined, elements.bindButton));
  elements.feishuButton.addEventListener("click", () => void feishuController.open());

  function deactivate() {
    bindingController.stop();
    feishuController.close(true);
  }

  return {
    load: loadChannels,
    render: renderChannels,
    deactivate,
    reset() {
      deactivate();
      state.requestId += 1;
      state.loading = false;
      state.channels = [];
      renderChannels();
    },
  };
}
