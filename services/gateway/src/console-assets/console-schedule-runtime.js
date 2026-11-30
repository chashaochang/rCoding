import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { refreshThemedSelect } from "./console-select.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-reasoning-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";

export function scheduleNotificationLabel(input = {}) {
  if (!input.notificationChannelIds?.length) return t("仅在会话中显示");
  const names = new Map((input.notificationChannels || []).map((c) => [c.id, c.name]));
  return input.notificationChannelIds.map((id) => names.get(id) || t("待确认渠道")).join("、");
}

export function scheduleConfigurationError(error) {
  const message = error instanceof Error ? error.message : String(error || "");
  const labels = {
    schedule_provider_required: "请选择 Provider", schedule_provider_unavailable: "Provider 已停用或不可用，请重新选择",
    schedule_model_required: "请选择模型", schedule_model_unavailable: "模型不属于所选 Provider，请重新选择",
    schedule_notification_channel_required: "请选择通知渠道", schedule_notification_channel_unavailable: "通知渠道未就绪，请检查连接和接收人",
    schedule_notification_mode_conflict: "请重新选择通知方式", schedule_reasoning_effort_unsupported: "该模型不支持所选推理强度",
    schedule_service_tier_unsupported: "该模型不支持所选速度", schedule_version_conflict: "任务已被修改，请重新打开后再保存",
    schedule_draft_token_invalid: "配置已变化，请刷新确认卡后重试", schedule_heartbeat_provider_fixed: "此任务沿用目标会话的 Provider 和模型",
  };
  const code = Object.keys(labels).find((key) => message.includes(key));
  return code ? t(labels[code]) : message;
}

/** 同一目录供任务表单和确认卡使用，切换只做本地筛选，不发额外请求。 */
export function createScheduleRuntimeControls({ documentRef = document, provider, model, mode, channels, reasoning, speed }) {
  let catalog = { providers: [], channels: [] };
  let heartbeat = false;
  let original = {};
  let loading = false;
  function syncSelects() {
    // 配置异步加载和联动修改不会触发 change，需同时同步可见控件。
    for (const select of [provider, model, mode, reasoning, speed]) if (select) refreshThemedSelect(select);
  }
  function option(select, value, label, disabled = false) {
    const node = documentRef.createElement("option");
    node.value = value; node.textContent = label; node.disabled = disabled; select.append(node);
  }
  function selectedProvider() { return catalog.providers.find((p) => p.providerConfigId === provider.value); }
  function capabilities() {
    const item = selectedProvider()?.models.find((m) => m.id === model.value);
    for (const [select, values] of [[reasoning, item?.supportedReasoningEfforts || []], [speed, item?.supportedServiceTiers || []]]) {
      if (!select) continue;
      const previous = select.value;
      select.replaceChildren(); option(select, "", t("默认"));
      for (const value of values) option(select, value, value);
      select.value = values.includes(previous) ? previous : "";
      select.disabled = heartbeat || !values.length;
    }
    syncSelects();
  }
  function models(value, preserve = false) {
    const current = selectedProvider();
    model.replaceChildren(); option(model, "", t("请选择模型"));
    for (const item of current?.models || []) option(model, item.id, item.label || item.id);
    if (value && !current?.models.some((m) => m.id === value) && preserve) option(model, value, `${value} (${t("不可用")})`, true);
    model.value = value || ""; capabilities();
  }
  provider.addEventListener("change", () => {
    if (reasoning) reasoning.value = "";
    if (speed) speed.value = "";
    models(selectedProvider()?.defaultModel || "");
  });
  model.addEventListener("change", capabilities);
  mode.addEventListener("change", () => { channels.hidden = mode.value === "none"; });
  return {
    setLoading(value) { loading = value; provider.disabled = loading || heartbeat; model.disabled = loading || heartbeat; syncSelects(); },
    setExecutionMode(value) { heartbeat = value === "heartbeat"; provider.disabled = loading || heartbeat; model.disabled = loading || heartbeat; capabilities(); },
    setTargetSession(session) {
      if (!heartbeat || loading) return;
      provider.value = session?.providerConfigId || "";
      models(session?.modelOverride || session?.modelLabel || "", true);
    },
    render() {
      this.load(catalog, { ...original, providerConfigId: provider.value, model: model.value,
        executionMode: heartbeat ? "heartbeat" : "assistant",
        reasoningEffort: reasoning?.value ?? original.reasoningEffort, serviceTier: speed?.value ?? original.serviceTier,
        notificationMode: mode.value, notificationChannelIds: Array.from(channels.querySelectorAll("input:checked"), (item) => item.value) });
    },
    load(options, input = {}) {
      loading = false;
      original = input;
      catalog = { providers: (options.providers || []).slice(0, 65), channels: (options.channels || []).slice(0, 50) };
      heartbeat = input.executionMode === "heartbeat";
      provider.replaceChildren(); option(provider, "", t("请选择 Provider"));
      for (const p of catalog.providers) option(provider, p.providerConfigId, p.label);
      if (input.providerConfigId && !catalog.providers.some((p) => p.providerConfigId === input.providerConfigId)) {
        option(provider, input.providerConfigId, `${input.providerDisplayName || t("原 Provider")} (${t("不可用")})`, true);
      }
      provider.value = input.providerConfigId || "";
      models(input.model, true);
      if (reasoning && Array.from(reasoning.options).some((o) => o.value === input.reasoningEffort)) reasoning.value = input.reasoningEffort;
      if (speed && Array.from(speed.options).some((o) => o.value === input.serviceTier)) speed.value = input.serviceTier;
      provider.disabled = heartbeat; model.disabled = heartbeat;
      mode.replaceChildren(); option(mode, "none", t("仅在会话中显示")); option(mode, "channels", t("推送到通知渠道"));
      mode.value = input.notificationMode || (input.notificationChannelIds?.length ? "channels" : "none");
      channels.replaceChildren();
      const all = [...catalog.channels];
      for (const id of input.notificationChannelIds || []) if (!all.some((c) => c.id === id)) all.push({ id, name: t("原渠道（不可用）"), enabled: false });
      for (const channel of all) {
        const label = documentRef.createElement("label"); label.className = "schedule-channel-option";
        const checkbox = documentRef.createElement("input"); checkbox.type = "checkbox"; checkbox.value = channel.id;
        checkbox.checked = input.notificationChannelIds?.includes(channel.id) || false;
        const ready = channel.enabled && channel.status === "connected" && channel.recipientConfigured;
        // 已选失效渠道仍可取消，避免用户只能关闭全部通知才能修正配置。
        checkbox.disabled = !ready && !checkbox.checked;
        checkbox.addEventListener("change", () => { checkbox.disabled = !ready && !checkbox.checked; });
        const text = documentRef.createElement("span"); text.textContent = channel.name + (!ready ? ` (${t("未就绪")})` : "");
        label.append(checkbox, text); channels.append(label);
      }
      if (!all.length) channels.textContent = t("没有可用通知渠道");
      channels.hidden = mode.value === "none";
      syncSelects();
    },
    read() {
      if (loading) throw new Error(t("正在加载配置…"));
      const current = selectedProvider();
      if (!heartbeat && !current) throw new Error(t("请选择可用的 Provider"));
      if (!heartbeat && !current.models.some((m) => m.id === model.value)) throw new Error(t("请选择可用的模型"));
      const selected = mode.value === "channels" ? Array.from(channels.querySelectorAll("input:checked")) : [];
      if (mode.value === "channels" && !selected.length) throw new Error(t("请选择通知渠道"));
      if (selected.length > 5 || selected.some((c) => !catalog.channels.some((entry) =>
        entry.id === c.value && entry.enabled && entry.status === "connected" && entry.recipientConfigured))) {
        throw new Error(t("请选择最多五个已就绪的通知渠道"));
      }
      const sameRuntime = original.providerConfigId === provider.value && original.model === model.value;
      const selectedModel = current?.models.find((item) => item.id === model.value);
      return { ...(heartbeat ? {} : { providerConfigId: provider.value, model: model.value,
        reasoningEffort: (reasoning ? reasoning.value : sameRuntime && selectedModel?.supportedReasoningEfforts?.includes(original.reasoningEffort) ? original.reasoningEffort : null) || null,
        serviceTier: (speed ? speed.value : sameRuntime && selectedModel?.supportedServiceTiers?.includes(original.serviceTier) ? original.serviceTier : null) || null }),
        notificationMode: mode.value, notificationChannelIds: selected.map((c) => c.value) };
    },
  };
}

export function createScheduleConfigurationEditor({ documentRef = document, input, requestJson, onSave, onClose }) {
  const root = documentRef.createElement("section"); root.className = "schedule-configuration-editor";
  const selects = {};
  for (const [key, title] of [["provider", "Provider"], ["model", "模型"], ["mode", "通知方式"]]) {
    const label = documentRef.createElement("label"); const text = documentRef.createElement("span"); text.textContent = t(title);
    const select = documentRef.createElement("select"); select.setAttribute("aria-label", t(title)); selects[key] = select;
    label.append(text, select); root.append(label);
  }
  const channels = documentRef.createElement("div"); channels.className = "schedule-channel-options"; root.append(channels);
  const error = documentRef.createElement("p"); error.className = "form-error"; error.setAttribute("role", "alert"); root.append(error);
  const buttons = documentRef.createElement("div"); buttons.className = "schedule-row-actions";
  const save = documentRef.createElement("button"); save.type = "button"; save.className = "primary-button"; save.textContent = t("保存配置"); save.disabled = true;
  const cancel = documentRef.createElement("button"); cancel.type = "button"; cancel.className = "ghost-button"; cancel.textContent = t("取消");
  buttons.append(cancel, save); root.append(buttons);
  const controls = createScheduleRuntimeControls({ documentRef, ...selects, channels });
  let closed = false;
  cancel.addEventListener("click", () => { closed = true; root.remove(); onClose(); });
  save.addEventListener("click", async () => {
    if (save.disabled) return;
    save.disabled = true; cancel.disabled = true; error.textContent = "";
    try { const values = controls.read(); await onSave(values); closed = true; root.remove(); }
    catch (failure) { error.textContent = scheduleConfigurationError(failure); save.disabled = false; cancel.disabled = false; }
  });
  void requestJson("/schedule-options").then((options) => {
    if (closed) return;
    controls.load(options, input); save.disabled = false;
  }).catch((failure) => { if (!closed) error.textContent = scheduleConfigurationError(failure); });
  return root;
}
