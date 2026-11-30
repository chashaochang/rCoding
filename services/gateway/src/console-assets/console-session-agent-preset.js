import { t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

const MAX_AGENT_PRESETS = 64;

export function isDeepSeekHarnessSessionProvider(provider) {
  return String(provider?.provider || "").trim() === "deepseek-harness";
}

function normalizePresetCatalog(value) {
  const presets = Array.isArray(value?.presets) ? value.presets : [];
  return presets.slice(0, MAX_AGENT_PRESETS).flatMap((preset) => {
    const id = String(preset?.id || "").trim();
    if (!id) return [];
    return [{
      id,
      name: String(preset?.name || "").trim() || id,
      description: String(preset?.description || "").trim(),
      isDefault: preset?.isDefault === true,
      broken: String(preset?.broken || "").trim(),
    }];
  });
}

export function createSessionAgentPresetController({
  elements,
  getSelectedProvider,
  isDevelopmentSession,
  requestJson,
  refreshSelect = () => {},
  onStateChange = () => {},
  isCreateLoading = () => false,
  documentRef = globalThis.document,
}) {
  let requestId = 0;
  let loading = false;
  let loadingProviderId = "";
  let loadedProviderId = "";
  let presets = [];
  let error = "";

  function selectedProvider() {
    return getSelectedProvider?.() || null;
  }

  function currentProviderId() {
    const provider = selectedProvider();
    if (!isDeepSeekHarnessSessionProvider(provider)) return "";
    return String(provider?.providerConfigId || "").trim();
  }

  function visible() {
    return Boolean(isDevelopmentSession?.() && isDeepSeekHarnessSessionProvider(selectedProvider()));
  }

  function createOption(value, label, options = {}) {
    const option = documentRef.createElement("option");
    option.value = value;
    option.textContent = label;
    option.disabled = options.disabled === true;
    option.title = options.title || "";
    return option;
  }

  function selectedPreset() {
    return presets.find((preset) => preset.id === elements.select.value && !preset.broken);
  }

  function renderHint() {
    if (loading) {
      elements.hint.textContent = t("正在加载 Agent 模式…");
      return;
    }
    if (error) {
      elements.hint.textContent = t("暂时无法加载 Agent 模式，将使用 DSH 默认模式。");
      return;
    }
    elements.hint.textContent = selectedPreset()?.description || "";
  }

  function render() {
    const show = visible();
    const providerId = currentProviderId();
    elements.field.classList.toggle("hidden", !show);
    if (!show) {
      elements.select.value = "";
      elements.select.disabled = true;
      elements.hint.textContent = "";
      return;
    }

    const matchesCurrentProvider = providerId
      && (providerId === loadedProviderId || providerId === loadingProviderId);
    const currentPresets = matchesCurrentProvider ? presets : [];
    const currentError = matchesCurrentProvider ? error : "";
    const currentLoading = loading && providerId === loadingProviderId;
    const priorValue = elements.select.value;
    elements.select.replaceChildren();

    if (currentLoading) {
      elements.select.append(createOption("", t("正在加载 Agent 模式…")));
      elements.select.value = "";
    } else if (currentPresets.length > 0) {
      const healthyPresets = currentPresets.filter((preset) => !preset.broken);
      const defaultPreset = healthyPresets.find((preset) => preset.isDefault);
      const selectedValue = healthyPresets.some((preset) => preset.id === priorValue)
        ? priorValue
        : defaultPreset?.id || "";
      if (!defaultPreset) {
        elements.select.append(createOption("", t("DSH 默认模式")));
      }
      for (const preset of currentPresets) {
        elements.select.append(createOption(
          preset.id,
          preset.broken
            ? tf("{name}（不可用）", { name: preset.name })
            : preset.name,
          {
            disabled: Boolean(preset.broken),
            title: preset.broken || preset.description,
          },
        ));
      }
      elements.select.value = selectedValue;
    } else {
      elements.select.append(createOption("", t("DSH 默认模式")));
      elements.select.value = "";
    }

    error = currentError;
    elements.select.disabled = Boolean(isCreateLoading()) || currentLoading;
    renderHint();
    refreshSelect(elements.select);
  }

  async function sync(options = {}) {
    const providerId = currentProviderId();
    if (!visible() || !providerId) {
      requestId += 1;
      loading = false;
      loadingProviderId = "";
      loadedProviderId = "";
      presets = [];
      error = "";
      render();
      onStateChange();
      return;
    }
    if (
      options.force !== true
      && (providerId === loadedProviderId || (loading && providerId === loadingProviderId))
    ) {
      render();
      return;
    }

    const currentRequestId = requestId + 1;
    requestId = currentRequestId;
    loading = true;
    loadingProviderId = providerId;
    loadedProviderId = "";
    presets = [];
    error = "";
    render();
    onStateChange();
    try {
      const result = await requestJson(
        `/providers/${encodeURIComponent(providerId)}/agent-presets`,
      );
      if (requestId !== currentRequestId || currentProviderId() !== providerId) return;
      presets = normalizePresetCatalog(result);
      loadedProviderId = providerId;
    } catch (loadError) {
      if (requestId !== currentRequestId || currentProviderId() !== providerId) return;
      presets = [];
      loadedProviderId = providerId;
      error = loadError instanceof Error ? loadError.message : t("加载 Agent 模式失败");
    } finally {
      if (requestId === currentRequestId && currentProviderId() === providerId) {
        loading = false;
        loadingProviderId = "";
        render();
        onStateChange();
      }
    }
  }

  function reset() {
    requestId += 1;
    loading = false;
    loadingProviderId = "";
    loadedProviderId = "";
    presets = [];
    error = "";
    render();
  }

  elements.select?.addEventListener?.("change", () => {
    renderHint();
  });

  return {
    isLoading: () => loading,
    load: () => sync({ force: true }),
    render,
    reset,
    sync,
    value: () => visible() ? String(elements.select.value || "").trim() : "",
  };
}
