const IDENTITY_RENDER_LIMIT = 100;

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function createElement(documentRef, tagName, className = "", content = "") {
  const node = documentRef.createElement(tagName);
  if (className) node.className = className;
  if (content !== "") node.textContent = content;
  return node;
}

function userMessage(error, fallback) {
  const code = error instanceof Error ? error.message : "";
  const messages = {
    channel_plugin_operation_in_progress: "已有插件操作正在进行，请稍后再试",
    channel_plugin_version_invalid: "飞书组件版本不可用",
    feishu_plugin_not_installed: "请先安装飞书组件",
    feishu_plugin_disabled: "请先启用飞书组件",
    feishu_plugin_not_ready: "飞书组件正在连接，请稍后再试",
    feishu_channels_exist: "请先删除所有飞书渠道，再卸载组件",
    feishu_app_already_exists: "这个飞书应用已用于其他启用中的渠道",
    feishu_app_id_required: "请输入 App ID",
    feishu_app_secret_required: "请输入 App Secret",
    feishu_allowlist_invalid: "请输入有效的用户或群标识",
    notification_channel_not_found: "飞书渠道已不存在，请刷新后重试",
  };
  return t(messages[code] || fallback);
}

export function buildFeishuChannelRequest(form, editing) {
  const name = text(form?.name) || "飞书";
  const appId = text(form?.appId);
  const appSecret = text(form?.appSecret);
  const domain = text(form?.domain) === "lark" ? "lark" : "feishu";
  if (!editing && !appId) throw new Error("feishu_app_id_required");
  if (!editing && !appSecret) throw new Error("feishu_app_secret_required");
  return {
    name,
    ...(appId ? { appId } : {}),
    ...(appSecret ? { appSecret } : {}),
    domain,
  };
}

export function feishuPluginPresentation(plugin) {
  if (!plugin?.installed) {
    return { label: t("未安装"), tone: "muted", action: "install" };
  }
  if (!plugin.enabled) {
    return { label: t("已停用"), tone: "muted", action: "enable" };
  }
  const states = {
    ready: ["可用", "ok"],
    starting: ["正在启动", "attention"],
    restarting: ["正在重连", "attention"],
    error: ["需要检查", "risk"],
    stopped: ["等待启动", "attention"],
  };
  const state = states[plugin.workerStatus] || states.stopped;
  return { label: t(state[0]), tone: state[1], action: "disable" };
}

function channelPresentation(channel) {
  if (!channel) return [t("待配置"), "muted"];
  if (!channel.enabled) return [t("已停用"), "muted"];
  if (channel.status === "connected") return [t("已连接"), "ok"];
  if (channel.status === "pending") return [t("正在连接"), "attention"];
  return [t("需要检查"), "risk"];
}

export function createConsoleFeishuChannelController({
  requestJson,
  notify = () => {},
  getChannels = () => [],
  reloadChannels = async () => {},
  documentRef = document,
  windowRef = window,
  confirmAction = async () => false,
}) {
  const byId = (id) => documentRef.getElementById(id);
  const elements = {
    dialog: byId("scheduleFeishuDialog"),
    close: byId("scheduleFeishuClose"),
    form: byId("scheduleFeishuForm"),
    title: byId("scheduleFeishuTitle"),
    pluginStatus: byId("scheduleFeishuPluginStatus"),
    pluginSummary: byId("scheduleFeishuPluginSummary"),
    installSection: byId("scheduleFeishuInstallSection"),
    install: byId("scheduleFeishuInstallButton"),
    update: byId("scheduleFeishuUpdateButton"),
    configSection: byId("scheduleFeishuConfigSection"),
    channelStatus: byId("scheduleFeishuChannelStatus"),
    channelSummary: byId("scheduleFeishuChannelSummary"),
    channelId: byId("scheduleFeishuChannelId"),
    name: byId("scheduleFeishuName"),
    appId: byId("scheduleFeishuAppId"),
    appSecret: byId("scheduleFeishuAppSecret"),
    domain: byId("scheduleFeishuDomain"),
    save: byId("scheduleFeishuSave"),
    error: byId("scheduleFeishuError"),
    pluginToggle: byId("scheduleFeishuPluginToggle"),
    uninstall: byId("scheduleFeishuUninstall"),
    bindingSection: byId("scheduleFeishuBindingSection"),
    bindingCreate: byId("scheduleFeishuBindingCreate"),
    bindingRefresh: byId("scheduleFeishuBindingRefresh"),
    bindingResult: byId("scheduleFeishuBindingResult"),
    bindingCode: byId("scheduleFeishuBindingCode"),
    bindingExpires: byId("scheduleFeishuBindingExpires"),
    adminList: byId("scheduleFeishuAdminList"),
    allowlistSection: byId("scheduleFeishuAllowlistSection"),
    allowlistKind: byId("scheduleFeishuAllowlistKind"),
    allowlistId: byId("scheduleFeishuAllowlistId"),
    allowlistAdd: byId("scheduleFeishuAllowlistAdd"),
    identitySearch: byId("scheduleFeishuIdentitySearch"),
    userList: byId("scheduleFeishuUserList"),
    chatList: byId("scheduleFeishuChatList"),
  };
  const state = {
    open: false,
    channelId: "",
    plugin: undefined,
    locks: new Set(),
  };

  function currentChannel() {
    return getChannels().find((channel) =>
      channel.type === "feishu" && channel.id === state.channelId
    );
  }

  async function withLock(key, button, operation) {
    if (state.locks.has(key)) return undefined;
    state.locks.add(key);
    if (button) button.disabled = true;
    try {
      return await operation();
    } finally {
      state.locks.delete(key);
      if (button?.isConnected) button.disabled = false;
    }
  }

  function setError(error, fallback) {
    const message = error ? userMessage(error, fallback) : "";
    elements.error.textContent = message;
    return message;
  }

  function fillForm(channel) {
    elements.channelId.value = channel?.id || "";
    elements.name.value = channel?.name || "飞书";
    elements.appId.value = "";
    elements.appSecret.value = "";
    elements.domain.value = channel?.feishu?.domain || "feishu";
    elements.appId.required = !channel;
    elements.appSecret.required = !channel;
    elements.appId.placeholder = channel?.feishu?.appIdMasked
      ? tf("已配置 {value}，留空不修改", { value: channel.feishu.appIdMasked })
      : t("飞书开放平台 App ID");
    elements.appSecret.placeholder = channel?.feishu?.secretConfigured
      ? t("已配置，留空不修改")
      : t("飞书开放平台 App Secret");
  }

  function renderIdentityList(container, identities, kind) {
    container.replaceChildren();
    const query = text(elements.identitySearch.value).toLowerCase();
    const filtered = (Array.isArray(identities) ? identities : []).filter((item) => {
      const label = `${text(item?.displayName)} ${text(item?.idMasked)}`.toLowerCase();
      return !query || label.includes(query);
    });
    if (!filtered.length) {
      container.append(createElement(documentRef, "span", "schedule-muted", t("暂无")));
      return;
    }
    for (const identity of filtered.slice(0, IDENTITY_RENDER_LIMIT)) {
      const row = createElement(documentRef, "div", "schedule-feishu-identity-row");
      const label = createElement(documentRef, "span");
      label.textContent = text(identity.displayName)
        ? `${identity.displayName} · ${identity.idMasked}`
        : identity.idMasked;
      const remove = createElement(documentRef, "button", "icon-button");
      remove.type = "button";
      remove.title = t("移除");
      remove.setAttribute("aria-label", t("移除"));
      remove.dataset.feishuAction = "remove-identity";
      remove.dataset.identityKind = kind;
      remove.dataset.identityKey = identity.key;
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"></path><path d="M8 6V4h8v2"></path><path d="m19 6-1 15H6L5 6"></path></svg>';
      row.append(label, remove);
      container.append(row);
    }
    if (filtered.length > IDENTITY_RENDER_LIMIT) {
      container.append(createElement(
        documentRef,
        "span",
        "schedule-muted",
        tf("另有 {count} 项，请搜索定位", {
          count: filtered.length - IDENTITY_RENDER_LIMIT,
        }),
      ));
    }
  }

  function renderIdentities(channel) {
    renderIdentityList(elements.adminList, channel?.feishu?.admins, "admin");
    renderIdentityList(elements.userList, channel?.feishu?.allowedUsers, "user");
    renderIdentityList(elements.chatList, channel?.feishu?.allowedChats, "chat");
  }

  function render() {
    const plugin = state.plugin;
    const pluginView = feishuPluginPresentation(plugin);
    const channel = currentChannel();
    const channelView = channelPresentation(channel);
    const pluginOperational = Boolean(
      plugin?.installed && plugin.enabled && plugin.workerStatus === "ready",
    );
    const stage = documentRef.getElementById("scheduleFeishuStage");
    if (stage) stage.textContent = t(!plugin?.installed ? "安装组件 → 配置应用 → 绑定管理员"
      : !pluginOperational ? "请先启用组件并等待连接就绪。"
        : !channel ? "下一步：填写应用凭据并保存渠道。"
          : !channel.feishu?.admins?.length ? "下一步：绑定管理员，并设置允许对话的用户或群。"
            : "渠道已配置；可管理接收对象和对话范围。");
    const maintenance = documentRef.getElementById("scheduleFeishuMaintenance");
    if (maintenance) { maintenance.hidden = !plugin?.installed; if (plugin?.installed && !plugin.enabled) maintenance.open = true; }
    elements.pluginStatus.className = `status-pill ${pluginView.tone}`;
    elements.pluginStatus.textContent = pluginView.label;
    elements.pluginSummary.textContent = pluginOperational
      ? t("飞书通知、对话和单次授权能力已就绪")
      : plugin?.installed ? t("组件已安装，启用并连接就绪后可使用。")
        : t("安装后可接收通知、发起对话并处理单次授权，组件约 30 MB");
    elements.installSection.classList.toggle("hidden", Boolean(plugin?.installed));
    elements.configSection.classList.toggle("hidden", !plugin?.installed);
    elements.save.classList.toggle("hidden", !plugin?.installed);
    elements.save.disabled = !pluginOperational;
    elements.save.title = pluginOperational
      ? t("保存飞书渠道")
      : t("请先等待飞书组件就绪");
    elements.pluginToggle.classList.toggle("hidden", !plugin?.installed);
    elements.uninstall.classList.toggle("hidden", !plugin?.installed);
    elements.pluginToggle.textContent = pluginView.action === "enable"
      ? t("启用组件")
      : t("停用组件");
    elements.update.classList.toggle("hidden", !(
      plugin?.installed
      && plugin.installedVersion
      && plugin.recommendedVersion
      && plugin.installedVersion !== plugin.recommendedVersion
    ));
    elements.uninstall.disabled = getChannels().some((item) => item.type === "feishu");
    elements.uninstall.title = elements.uninstall.disabled
      ? t("请先删除所有飞书渠道")
      : t("卸载飞书组件");
    elements.channelStatus.className = `status-pill ${channelView[1]}`;
    elements.channelStatus.textContent = channelView[0];
    elements.channelSummary.textContent = channel
      ? channel.feishu?.botName
        ? `${channel.feishu.botName} · ${channel.feishu.appIdMasked}`
        : tf("应用 {value}", { value: channel.feishu?.appIdMasked || t("已配置") })
      : t("填写应用凭据后创建飞书渠道");
    elements.bindingSection.classList.toggle("hidden", !channel);
    elements.allowlistSection.classList.toggle("hidden", !channel);
    elements.bindingCreate.disabled = !pluginOperational;
    elements.title.textContent = channel ? t("管理飞书渠道") : t("接入飞书");
    renderIdentities(channel);
  }

  async function loadPlugin() {
    const response = await requestJson("/channel-plugins");
    state.plugin = Array.isArray(response.plugins)
      ? response.plugins.find((plugin) => plugin.id === "feishu")
      : undefined;
  }

  async function refreshChannel() {
    await reloadChannels();
    const channel = currentChannel();
    if (!channel && state.channelId) state.channelId = "";
    fillForm(channel);
    render();
  }

  async function open(channelId = "") {
    state.open = true;
    state.channelId = text(channelId);
    elements.dialog.classList.remove("hidden");
    elements.dialog.setAttribute("aria-hidden", "false");
    documentRef.body.classList.add("schedule-editor-open");
    setError();
    fillForm(currentChannel());
    render();
    try {
      await loadPlugin();
      render();
      windowRef.requestAnimationFrame(() => {
        (state.plugin?.installed ? elements.name : elements.install).focus();
      });
    } catch (error) {
      setError(error, "飞书状态加载失败");
    }
  }

  function close(force = false) {
    if (!force && state.locks.size) return;
    state.open = false;
    elements.dialog.classList.add("hidden");
    elements.dialog.setAttribute("aria-hidden", "true");
    documentRef.body.classList.remove("schedule-editor-open");
    elements.bindingResult.classList.add("hidden");
    elements.identitySearch.value = "";
  }

  async function installOrUpdate(action, button) {
    await withLock(action, button, async () => {
      setError();
      const version = state.plugin?.recommendedVersion;
      const response = await requestJson(`/channel-plugins/feishu/${action}`, {
        method: "POST",
        body: JSON.stringify(version ? { version } : {}),
      });
      state.plugin = response.plugin;
      render();
      notify(action === "install" ? t("飞书组件已安装") : t("飞书组件已更新"), "ok");
    }).catch((error) => setError(error, action === "install" ? "安装失败" : "更新失败"));
  }

  async function submit(event) {
    event.preventDefault();
    const channel = currentChannel();
    await withLock("save", elements.save, async () => {
      setError();
      const body = buildFeishuChannelRequest({
        name: elements.name.value,
        appId: elements.appId.value,
        appSecret: elements.appSecret.value,
        domain: elements.domain.value,
      }, Boolean(channel));
      const response = await requestJson(
        channel
          ? `/notification-channels/${encodeURIComponent(channel.id)}/feishu`
          : "/notification-channels/feishu",
        {
          method: channel ? "PUT" : "POST",
          body: JSON.stringify(body),
        },
      );
      state.channelId = response.channel?.id || channel?.id || "";
      await refreshChannel();
      notify(channel ? t("飞书渠道已更新") : t("飞书渠道已创建"), "ok");
    }).catch((error) => setError(error, "飞书渠道保存失败"));
  }

  async function createBinding() {
    const channel = currentChannel();
    if (!channel) return;
    await withLock("binding", elements.bindingCreate, async () => {
      setError();
      const response = await requestJson(
        `/notification-channels/${encodeURIComponent(channel.id)}/feishu/binding-code`,
        { method: "POST", body: "{}" },
      );
      elements.bindingCode.textContent = response.code || "";
      elements.bindingExpires.textContent = response.expiresAt
        ? tf("请在 {time} 前私聊机器人发送此码", {
            time: new Date(response.expiresAt).toLocaleTimeString(
              getConsoleLocale() === "en" ? "en-US" : "zh-CN",
              { hour: "2-digit", minute: "2-digit" },
            ),
          })
        : t("请在 10 分钟内私聊机器人发送此码");
      elements.bindingResult.classList.remove("hidden");
    }).catch((error) => setError(error, "绑定码生成失败"));
  }

  async function addAllowlist() {
    const channel = currentChannel();
    if (!channel) return;
    await withLock("allowlist-add", elements.allowlistAdd, async () => {
      setError();
      const id = text(elements.allowlistId.value);
      if (!id) throw new Error("feishu_allowlist_invalid");
      await requestJson(
        `/notification-channels/${encodeURIComponent(channel.id)}/feishu/allowlist`,
        {
          method: "POST",
          body: JSON.stringify({ kind: elements.allowlistKind.value, id }),
        },
      );
      elements.allowlistId.value = "";
      await refreshChannel();
      notify(t("白名单已更新"), "ok");
    }).catch((error) => setError(error, "白名单更新失败"));
  }

  async function removeIdentity(button) {
    const channel = currentChannel();
    const kind = button.dataset.identityKind;
    const key = button.dataset.identityKey;
    if (!channel || !key || !["admin", "user", "chat"].includes(kind)) return;
    await withLock(`remove:${kind}:${key}`, button, async () => {
      const list = kind === "admin" ? channel.feishu?.admins
        : kind === "user" ? channel.feishu?.allowedUsers : channel.feishu?.allowedChats;
      const identity = list?.find((item) => item.key === key);
      const name = [identity?.displayName, identity?.idMasked].filter(Boolean).join(" · ") || key;
      const confirmed = await confirmAction({
        title: t(kind === "admin" ? "移除管理员" : "移除对话授权"),
        message: `${channel.name || t("飞书渠道")}\n${name}\n${t(kind === "admin"
          ? "移除后，此身份不能再通过本渠道处理管理员操作。其他对话授权保持不变。"
          : "移除后，此用户或群将失去本条对话授权；其他已有授权保持不变。")}`,
        confirmLabel: t("移除"), cancelLabel: t("取消"), tone: "danger", returnFocus: button,
      });
      if (!confirmed) return;
      const path = kind === "admin"
        ? `/notification-channels/${encodeURIComponent(channel.id)}/feishu/admins/${encodeURIComponent(key)}`
        : `/notification-channels/${encodeURIComponent(channel.id)}/feishu/allowlist/${kind}/${encodeURIComponent(key)}`;
      await requestJson(path, { method: "DELETE" });
      await refreshChannel();
      notify(kind === "admin" ? t("管理员已移除") : t("白名单已更新"), "ok");
    }).catch((error) => setError(error, "移除失败"));
  }

  async function togglePlugin() {
    if (!state.plugin?.installed) return;
    const action = state.plugin.enabled ? "disable" : "enable";
    await withLock("plugin-toggle", elements.pluginToggle, async () => {
      const response = await requestJson(`/channel-plugins/feishu/${action}`, {
        method: "POST",
        body: "{}",
      });
      state.plugin = response.plugin;
      await refreshChannel();
      notify(action === "enable" ? t("飞书组件已启用") : t("飞书组件已停用"), "ok");
    }).catch((error) => setError(error, "组件状态更新失败"));
  }

  async function uninstall() {
    if (!state.plugin?.installed || elements.uninstall.disabled) return;
    const confirmed = await confirmAction({
      title: t("卸载飞书组件"),
      message: t("卸载飞书组件？之后需要重新安装才能使用飞书渠道。"),
      confirmLabel: t("确认卸载"),
      cancelLabel: t("取消"),
      tone: "danger",
    });
    if (!confirmed) return;
    await withLock("uninstall", elements.uninstall, async () => {
      await requestJson("/channel-plugins/feishu", { method: "DELETE" });
      await loadPlugin();
      fillForm(undefined);
      render();
      notify(t("飞书组件已卸载"), "ok");
    }).catch((error) => setError(error, "卸载失败"));
  }

  elements.close.addEventListener("click", () => close());
  elements.dialog.addEventListener("click", (event) => {
    if (event.target === elements.dialog) close();
  });
  elements.form.addEventListener("submit", (event) => void submit(event));
  elements.install.addEventListener("click", () => void installOrUpdate("install", elements.install));
  elements.update.addEventListener("click", () => void installOrUpdate("update", elements.update));
  elements.pluginToggle.addEventListener("click", () => void togglePlugin());
  elements.uninstall.addEventListener("click", () => void uninstall());
  elements.bindingCreate.addEventListener("click", () => void createBinding());
  elements.bindingRefresh.addEventListener("click", () => void refreshChannel());
  elements.allowlistAdd.addEventListener("click", () => void addAllowlist());
  elements.identitySearch.addEventListener("input", () => renderIdentities(currentChannel()));
  elements.configSection.addEventListener("click", (event) => {
    const button = event.target instanceof Element
      ? event.target.closest('[data-feishu-action="remove-identity"]')
      : null;
    if (button) void removeIdentity(button);
  });
  documentRef.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.open) close();
  });

  return { open, close, render };
}
import { getConsoleLocale, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
