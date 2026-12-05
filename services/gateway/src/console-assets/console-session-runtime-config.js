import {
  normalizeRuntimeConfigForModel,
  reasoningOptionsForModel,
  supportsFastServiceTier,
} from "./console-select.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-reasoning-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-provider-select-20261105-antigravity-20261121";
import { clearNode, el } from "./console-utils.js?v=console-history-event-merge-20260928-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-provider-dialog-system-channels-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-app-event-policy-20261021-subagent-lifecycle-20261022-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-claude-details-20261028-context-create-20261029-file-drawer-20261029-session-unlimited-20261029-process-tones-20261030-agent-metrics-20261102-agent-launch-20261102-agent-history-20261102-provider-select-20261105-antigravity-20261121-process-plan-20261127-deveco-code-20261126-acp-context-snapshot-20261130";

import {
  providerRuntimeConfigRequest,
  resolveConsoleProviderCapabilities,
} from "./console-provider-capabilities.js?v=console-provider-capabilities-20260912-schedule-recovery-20261020-handoff-20261119-antigravity-20261123-capabilities-deveco-code-20261126";
import {
  providerDefaultModelDescriptor,
} from "./console-provider-model-default.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import { getConsoleLocale, t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

import { createBoltIconNode, createModelPicker, formatShortEffortLabel } from "./console-model-picker.js?v=create-draft-20261029-context-create-20261029-antigravity-20261123-capabilities-unified-picker-v2-20261127";
import { providerIconDescriptor, resolveModelBrandKey } from "./console-provider-icon.js";

export function sessionRuntimeConfigFromSession(session) {
  return {
    sessionId: session?.id || "",
    model: session?.modelOverride === null
      ? ""
      : String(session?.modelOverride ?? session?.modelLabel ?? ""),
    reasoningEffort: String(session?.reasoningEffort || ""),
    serviceTier: session?.serviceTier === "fast" ? "fast" : "",
  };
}

export function runtimeConfigRadioTargetIndex(key, currentIndex, optionCount) {
  if (optionCount <= 0 || currentIndex < 0 || currentIndex >= optionCount) {
    return null;
  }
  if (key === "Home") {
    return 0;
  }
  if (key === "End") {
    return optionCount - 1;
  }
  const offset = {
    ArrowLeft: -1,
    ArrowUp: -1,
    ArrowRight: 1,
    ArrowDown: 1,
  }[key];
  return typeof offset === "number"
    ? (currentIndex + offset + optionCount) % optionCount
    : null;
}

export function shouldCloseRuntimeConfigForScroll(popover, target) {
  return !popover || !target || !popover.contains(target);
}

export function canUpdateSessionRuntimeConfig(capabilities) {
  const resolved = resolveConsoleProviderCapabilities(capabilities);
  return resolved.actions.updateRuntimeConfig
    && (
      resolved.runtimeConfig.model
      || resolved.runtimeConfig.reasoningEffort
      || resolved.runtimeConfig.serviceTier
    );
}

export function createConsoleSessionRuntimeConfigController(options) {
  const {
    state,
    elements,
    getSelectedSession,
    getSessionModels,
    getProviderCatalog,
    getProviderCapabilities,
    requestJson,
    saveDraft = null,
    upsertSession,
    notify,
    renderShell,
    unifiedPicker = false,
    documentRef = globalThis.document,
    requestFrame = globalThis.requestAnimationFrame?.bind(globalThis),
  } = options;

  // 强度仍使用原弹层；模型浮层按需创建，关闭时释放目录快照。
  let modelPicker = null;
  let modelPickerPopover = null;
  let modelPickerSessionId = "";
  let modelPickerConfigId = "";
  let currentReasoningOptions = [];
  let currentReasoningValue = "";
  let effortDrag = null;

  function selectedSession() {
    return getSelectedSession?.() || null;
  }

  function sessionModels(session) {
    return getSessionModels?.(session) || [];
  }

  function sessionCatalog(session) {
    return getProviderCatalog?.(session) || {};
  }

  function capabilitiesFor(session) {
    return resolveConsoleProviderCapabilities(
      getProviderCapabilities?.(session) || session,
    );
  }

  function canConfigure(session) {
    const capabilities = capabilitiesFor(session);
    // 新建会话仅改草稿，无需在线更新能力。
    return typeof saveDraft === "function"
      ? Object.values(capabilities.runtimeConfig).some((value) => value === true)
      : canUpdateSessionRuntimeConfig(capabilities);
  }

  function findModel(models, modelId) {
    const normalizedModelId = String(modelId || "").trim();
    return models.find((model) => model.id === normalizedModelId);
  }

  function activeModel(models, draft, catalog = {}) {
    const modelId = String(draft?.model || "").trim();
    const defaultModel = providerDefaultModelDescriptor(catalog).model;
    return findModel(models, modelId || defaultModel);
  }

  function reasoningLabel(value) {
    const normalized = String(value || "");
    if (!normalized) return t("选择推理强度");
    return reasoningOptionsForModel({ supportedReasoningEfforts: [normalized] })
      .find((item) => item.value === normalized)?.label || normalized;
  }

  function modelLabel(models, draft, catalog = {}) {
    const modelId = String(draft?.model || "").trim();
    const model = findModel(models, modelId);
    const descriptor = providerDefaultModelDescriptor(catalog);
    const resolved = model || (!modelId && findModel(models, descriptor.model));
    return resolved?.label || resolved?.id || modelId
      || t(descriptor.source === "runtime-default" ? "由 Provider 决定" : "选择模型");
  }

  function draftForSelectedSession() {
    const session = selectedSession();
    if (!session) {
      return null;
    }
    if (state.sessionRuntimeConfigDraft?.sessionId === session.id) {
      return state.sessionRuntimeConfigDraft;
    }
    return sessionRuntimeConfigFromSession(session);
  }

  function configsEqual(left, right) {
    return left?.sessionId === right?.sessionId
      && String(left?.model || "") === String(right?.model || "")
      && String(left?.reasoningEffort || "") === String(right?.reasoningEffort || "")
      && String(left?.serviceTier || "") === String(right?.serviceTier || "");
  }

  function normalizedDraft(draft, model) {
    if (!model) {
      return {
        ...draft,
        model: String(draft.model || ""),
        reasoningEffort: String(draft.reasoningEffort || ""),
        serviceTier: draft.serviceTier === "fast" ? "fast" : "",
      };
    }
    return {
      sessionId: draft.sessionId,
      ...normalizeRuntimeConfigForModel(draft, model),
    };
  }

  function renderOptionGroup(container, optionsList, selectedValue, onSelect, variant = "list") {
    if (!container) {
      return;
    }
    const optionsKey = [
      getConsoleLocale(),
      variant,
      selectedValue,
      state.sessionRuntimeConfigSaving ? "saving" : "ready",
      ...optionsList.map((item) => (
        `${item.value}:${item.label}:${item.subtitle || ""}:${item.disabled ? "1" : "0"}`
      )),
    ].join("|");
    // 草稿不变时保留按钮和键盘位置。
    if (container.dataset.optionsKey === optionsKey) {
      return;
    }

    const focusedValue = container.contains(documentRef.activeElement)
      ? documentRef.activeElement?.dataset?.runtimeConfigValue
      : undefined;
    clearNode(container);
    const rovingOption = optionsList.find((item) => (
      item.value === selectedValue && !item.disabled
    )) || optionsList.find((item) => !item.disabled);
    let focusTarget = null;
    optionsList.forEach((item, index) => {
      const selected = item.value === selectedValue;
      const button = el("button", "session-runtime-effort-stop");
      button.type = "button";
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", selected ? "true" : "false");
      button.dataset.runtimeConfigValue = item.value;
      button.disabled = Boolean(item.disabled);
      button.setAttribute(
        "aria-disabled",
        state.sessionRuntimeConfigSaving || item.disabled ? "true" : "false",
      );
      button.tabIndex = item === rovingOption ? 0 : -1;
      // 圆点档位名保留读屏/悬停；模型使用共享菜单。
      const stopLabel = item.subtitle ? `${item.label} · ${item.subtitle}` : item.label;
      button.setAttribute("aria-label", stopLabel);
      button.title = stopLabel;
      button.dataset.effortIndex = String(index);
      button.style.setProperty(
        "--stop-progress",
        String(effortProgress(index, optionsList.length)),
      );
      button.append(el("span", "session-runtime-effort-dot"));
      button.addEventListener("click", (event) => {
        // 指针事件统一处理鼠标/触摸；此处仅处理键盘（detail=0）。
        if (variant === "effort" && event.detail > 0) {
          return;
        }
        if (!state.sessionRuntimeConfigSaving && !item.disabled) {
          onSelect(item.value);
        }
      });
      container.append(button);
      if (focusedValue === item.value && !item.disabled) {
        focusTarget = button;
      }
    });
    container.dataset.optionsKey = optionsKey;
    if (focusTarget) {
      // 节点已挂载，立即恢复焦点；延迟到下一帧会覆盖紧接着的方向键操作。
      focusTarget.focus({ preventScroll: true });
    }
  }

  function effortProgress(index, count) {
    return count <= 1 ? 0.5 : index / (count - 1);
  }

  // 档位越多滑轨越矮，与 App 的推理强度滑轨保持一致的密度。
  function effortTrackHeight(count) {
    if (count >= 7) return 36;
    if (count >= 5) return 40;
    return 44;
  }

  function effortStopsContainer() {
    return elements.reasoningGroup?.querySelector(".session-runtime-effort-stops") || null;
  }

  function setEffortProgress(progress, previewIndex = null) {
    const track = elements.reasoningGroup;
    if (!track) {
      return;
    }
    track.style.setProperty("--effort-progress", String(progress));
    const count = currentReasoningOptions.length;
    const visibleIndex = previewIndex ?? currentReasoningOptions.findIndex((item) => (
      item.value === currentReasoningValue
    ));
    for (const stop of effortStopsContainer()?.children || []) {
      stop.classList.toggle(
        "is-filled",
        visibleIndex >= 0 && Number(stop.dataset.effortIndex) <= visibleIndex,
      );
    }
    const previewOption = previewIndex === null ? null : currentReasoningOptions[previewIndex];
    if (previewOption && elements.reasoningValue) {
      elements.reasoningValue.textContent = previewOption.label;
    }
    elements.rootPanel?.classList.toggle(
      "is-ultra",
      (previewOption?.value ?? currentReasoningValue) === "ultra" && count > 0,
    );
  }

  function currentProviderConfigId(session = selectedSession()) {
    const catalog = sessionCatalog(session);
    // 旧会话未记录配置 ID 时只借当前解析出的目录 ID，不能用 provider 类型合并配置。
    return String(session?.providerConfigId || catalog.providerConfigId || "");
  }

  function disposeModelPicker() {
    const picker = modelPicker;
    modelPicker = null;
    picker?.close(false);
    picker?.destroy();
    elements.button?.setAttribute("aria-expanded", state.sessionRuntimeConfigOpen ? "true" : "false");
    elements.modelButton?.setAttribute("aria-expanded", "false");
    modelPickerPopover?.remove();
    modelPickerPopover = null;
    modelPickerSessionId = "";
    modelPickerConfigId = "";
  }

  function isUnifiedDirectMode(session = selectedSession()) {
    return Boolean(unifiedPicker && session && capabilitiesFor(session).runtimeConfig.model);
  }

  function resolveSessionBrandKey(session, draft, label) {
    const fromModel = resolveModelBrandKey(`${draft?.model || ""} ${label || ""}`);
    if (fromModel) return fromModel;
    const provider = String(session?.provider || "").toLowerCase();
    if (provider === "claude-code") return "anthropic";
    if (provider === "deepseek-harness") return "deepseek";
    if (provider === "codex") return "openai";
    if (provider === "antigravity") return "google";
    return "";
  }

  function docEl(tag, className, text) {
    const node = documentRef.createElement(tag);
    node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderUnifiedAnchorSummary(session, draft, modelText, effortValue, effortLabel, fastEnabled, hasReasoning) {
    const summaryEl = elements.summary;
    if (!summaryEl) return;
    summaryEl.replaceChildren();
    summaryEl.classList.add("is-unified-summary");
    const brandKey = resolveSessionBrandKey(session, draft, modelText);
    const descriptor = providerIconDescriptor(brandKey);
    if (descriptor) {
      const img = documentRef.createElement("img");
      img.className = "runtime-summary-brand-icon";
      img.src = descriptor.src;
      img.width = 15;
      img.height = 15;
      img.alt = "";
      img.setAttribute("aria-hidden", "true");
      img.draggable = false;
      if (descriptor.darkFilter && documentRef?.documentElement?.dataset?.resolvedTheme === "dark") {
        img.style.filter = descriptor.darkFilter;
      }
      summaryEl.append(img);
    }
    summaryEl.append(docEl("span", "runtime-summary-model", modelText));
    if (hasReasoning) {
      const shortEffort = formatShortEffortLabel(effortValue, effortLabel);
      if (shortEffort) {
        summaryEl.append(docEl(
          "span",
          `runtime-summary-effort${effortValue === "ultra" ? " is-ultra" : ""}`,
          shortEffort,
        ));
      }
    }
    if (fastEnabled) {
      const fastTag = docEl("span", "runtime-summary-fast");
      fastTag.setAttribute("aria-hidden", "true");
      fastTag.append(createBoltIconNode(documentRef));
      summaryEl.append(fastTag);
    }
  }

  function openModelPicker() {
    const session = selectedSession();
    if (!session || !state.sessionRuntimeConfigOpen || state.sessionRuntimeConfigSaving
      || !capabilitiesFor(session).runtimeConfig.model) return;
    disposeModelPicker();
    const configId = currentProviderConfigId(session);
    if (!configId) return;
    const directUnified = isUnifiedDirectMode(session);
    const modelOnly = runtimeLayout(session, draftForSelectedSession()).modelOnly;
    const anchor = (directUnified || modelOnly) ? elements.button : elements.modelButton;
    modelPickerSessionId = session.id;
    modelPickerConfigId = configId;
    state.sessionRuntimeConfigView = "model";
    modelPickerPopover = documentRef.createElement("div");
    const host = elements.button.closest?.('[role="dialog"], dialog') || documentRef.body;
    host.append(modelPickerPopover);
    modelPicker = createModelPicker({
      anchor,
      popover: modelPickerPopover,
      bindAnchor: false,
      unified: directUnified,
      keepOpenOnSelect: directUnified,
      t,
      getCatalog: () => {
        const current = selectedSession();
        const catalog = sessionCatalog(current);
        return [{ ...catalog, providerConfigId: currentProviderConfigId(current),
          label: catalog.label || currentProviderConfigId(current), models: sessionModels(current) }];
      },
      getSelection: () => {
        const current = selectedSession();
        const currentDraft = draftForSelectedSession();
        const fallbackModel = directUnified ? providerDefaultModelDescriptor(sessionCatalog(current)).model : "";
        return {
          providerConfigId: currentProviderConfigId(current),
          modelId: currentDraft?.model || fallbackModel || "",
        };
      },
      ...(directUnified ? {
        getReasoning: () => {
          const current = selectedSession();
          const currentDraft = draftForSelectedSession();
          if (!current || !currentDraft) return null;
          const layout = runtimeLayout(current, currentDraft);
          return {
            options: layout.reasoningOptions,
            value: layout.effectiveReasoning,
            showSpeed: layout.showSpeed,
            fastEnabled: currentDraft.serviceTier === "fast",
            disabled: Boolean(state.sessionRuntimeConfigSaving),
          };
        },
        onSelectReasoning: (value) => selectReasoning(value),
        onToggleFast: (enabled) => selectServiceTier(enabled ? "fast" : ""),
      } : {}),
      onSelect: ({ providerConfigId, modelId }) => {
        // 打开后切会话或切配置时，旧选项不能写到新草稿/正式会话。
        if (selectedSession()?.id !== session.id || providerConfigId !== configId
          || currentProviderConfigId() !== configId) return;
        selectModel(modelId);
      },
      onClose: ({ reason, restoreFocus }) => {
        if (reason === "programmatic" || reason === "select") return;
        if (reason === "escape" && !modelOnly && !directUnified) {
          state.sessionRuntimeConfigView = "root";
          render(selectedSession());
        } else {
          close({ restoreFocus: false });
          // Tab 必须同步回到入口再让浏览器跳转；requestFrame 会把焦点抢回来。
          if (restoreFocus) elements.button.focus({ preventScroll: true });
        }
      },
    });
    render(session);
    modelPicker.open();
  }

  // 渲染、打开和选模型共用此控件能力判断。
  function runtimeLayout(session, draft) {
    const capabilities = capabilitiesFor(session);
    const currentModel = activeModel(sessionModels(session), draft, sessionCatalog(session));
    const supportsFast = capabilities.runtimeConfig.serviceTier
      && supportsFastServiceTier(currentModel);
    const showSpeed = Boolean(
      capabilities.runtimeConfig.serviceTier
      && (supportsFast || draft?.serviceTier === "fast"),
    );
    const supportsReasoning = capabilities.runtimeConfig.reasoningEffort;
    const allowUnset = session?.sessionType === "assistant";
    // 对话的空值表示不向上游指定强度，不能显示成模型默认档，更不能与显式none混用。
    let reasoningOptions = supportsReasoning
      ? reasoningOptionsForModel(currentModel).filter((item) => item.value)
      : [];
    // 历史档位不能扩充模型能力；否则不支持推理的模型会因旧 low 值重新显示入口。
    const modelDefaultEffort = String(currentModel?.reasoning?.defaultEffort || "");
    const defaultEffort = reasoningOptions.some((item) => item.value === modelDefaultEffort)
      ? modelDefaultEffort
      : "";
    if (defaultEffort) {
      // 悬停提示和读屏标出哪一档是模型默认。
      reasoningOptions = reasoningOptions.map((item) => (
        item.value === defaultEffort ? { ...item, subtitle: t("默认") } : item
      ));
    }
    if (allowUnset && supportsReasoning && (reasoningOptions.length || draft?.reasoningEffort)) {
      // 模型移除了旧档位时仍保留清除入口，但不把历史值重新添加为模型能力。
      reasoningOptions.unshift({ value: "", label: t("不指定") });
    }
    // 新建草稿必须显示真实提交值，不能把未选择画成默认档而忽略用户首次点选。
    const effectiveReasoning = String(draft?.reasoningEffort || "")
      || (allowUnset || typeof saveDraft === "function" ? "" : defaultEffort);
    const effectiveReasoningLabel = reasoningOptions.find((item) => (
      item.value === effectiveReasoning
    ))?.label || reasoningLabel(effectiveReasoning);
    // 没有可选档位时：输入栏不显示推理强度，弹层也不展示空滑轨。
    const hasReasoningChoice = reasoningOptions.length > 0;
    return {
      currentModel,
      showSpeed,
      reasoningOptions,
      effectiveReasoning,
      effectiveReasoningLabel,
      hasReasoningChoice,
      // 既没有强度可选也没有快速开关时，弹层只剩模型，直接展示模型列表。
      modelOnly: Boolean(capabilities.runtimeConfig.model && !hasReasoningChoice && !showSpeed),
    };
  }

  function render(session = selectedSession()) {
    if (!elements.button) {
      return;
    }
    const capabilities = capabilitiesFor(session);
    const available = Boolean(session && canConfigure(session));
    if (!available && state.sessionRuntimeConfigOpen) {
      state.sessionRuntimeConfigOpen = false;
      state.sessionRuntimeConfigView = "root";
      state.sessionRuntimeConfigDraft = null;
    }
    if (
      state.sessionRuntimeConfigOpen
      && state.sessionRuntimeConfigDraft?.sessionId !== session?.id
    ) {
      state.sessionRuntimeConfigOpen = false;
      state.sessionRuntimeConfigView = "root";
      state.sessionRuntimeConfigDraft = null;
    }

    const draft = draftForSelectedSession();
    const models = sessionModels(session);
    const catalog = sessionCatalog(session);
    const currentModelLabel = modelLabel(models, draft, catalog);
    const {
      showSpeed,
      reasoningOptions,
      effectiveReasoning,
      effectiveReasoningLabel: currentReasoningLabel,
      hasReasoningChoice,
      modelOnly,
    } = runtimeLayout(session, draft);
    const summaryParts = [
      capabilities.runtimeConfig.model ? currentModelLabel : "",
      capabilities.runtimeConfig.serviceTier && draft?.serviceTier === "fast"
        ? t("快速")
        : "",
      hasReasoningChoice ? currentReasoningLabel : "",
    ].filter(Boolean);
    const disabled = !available || state.sessionRuntimeConfigSaving;
    const open = Boolean(available && state.sessionRuntimeConfigOpen);

    const directUnified = isUnifiedDirectMode(session);
    if (available && directUnified) {
      renderUnifiedAnchorSummary(
        session,
        draft,
        currentModelLabel,
        effectiveReasoning,
        currentReasoningLabel,
        capabilities.runtimeConfig.serviceTier && draft?.serviceTier === "fast",
        hasReasoningChoice,
      );
      elements.button.classList.add("is-unified-trigger");
    } else {
      elements.summary.classList.remove("is-unified-summary");
      elements.summary.textContent = available ? summaryParts.join(" · ") : t("运行配置");
      elements.button.classList.remove("is-unified-trigger");
    }
    elements.button.classList.toggle("hidden", !available);
    elements.button.disabled = disabled;
    elements.button.setAttribute("aria-expanded", open ? "true" : "false");
    elements.button.setAttribute(
      "aria-busy",
      state.sessionRuntimeConfigSaving ? "true" : "false",
    );
    const rootOpen = open && !modelOnly && !directUnified;
    elements.popover.classList.toggle("hidden", !rootOpen);
    elements.popover.setAttribute("aria-hidden", rootOpen ? "false" : "true");
    elements.popover.setAttribute(
      "aria-busy",
      state.sessionRuntimeConfigSaving ? "true" : "false",
    );

    if (!open) {
      disposeModelPicker();
      return;
    }
    if (modelPicker && (modelPickerSessionId !== session.id || modelPickerConfigId !== currentProviderConfigId(session))) {
      disposeModelPicker();
      close();
      return;
    }
    const modelView = state.sessionRuntimeConfigView === "model";
    const fastEnabled = draft?.serviceTier === "fast";
    elements.popover.classList.remove("is-model-only");
    elements.rootPanel.classList.remove("hidden");
    elements.rootPanel.setAttribute("aria-hidden", "false");
    elements.modelButton.setAttribute("aria-expanded", modelView ? "true" : "false");
    elements.modelValue.textContent = currentModelLabel;
    // 与 App 一致：面板标题显示当前推理强度，不支持推理强度时退回“模型”。
    elements.rootPanel.classList.toggle("has-reasoning", hasReasoningChoice);
    if (!effortDrag) {
      elements.reasoningValue.textContent = hasReasoningChoice
        ? currentReasoningLabel
        : t("模型");
    }
    elements.modelButton.classList.toggle(
      "hidden",
      !capabilities.runtimeConfig.model,
    );
    elements.modelButton.disabled = !capabilities.runtimeConfig.model;
    elements.modelButton.setAttribute(
      "aria-disabled",
      state.sessionRuntimeConfigSaving ? "true" : "false",
    );

    if (elements.fastToggle) {
      // 不支持速度档位的 Provider 只保留占位，保证标题始终居中。
      elements.fastToggle.classList.toggle("is-placeholder", !showSpeed);
      elements.fastToggle.classList.toggle("active", fastEnabled);
      elements.fastToggle.setAttribute("aria-pressed", fastEnabled ? "true" : "false");
      elements.fastToggle.setAttribute("aria-hidden", showSpeed ? "false" : "true");
      elements.fastToggle.tabIndex = showSpeed ? 0 : -1;
      // showSpeed 已排除“模型不支持且未开启”的情况；已开启但新模型不支持时仍允许关闭。
      elements.fastToggle.disabled = !showSpeed || state.sessionRuntimeConfigSaving;
      elements.fastToggle.title = `${t("快速")} · ${t("响应更快，用量更高")}`;
    }

    currentReasoningOptions = reasoningOptions;
    currentReasoningValue = effectiveReasoning;
    elements.reasoningSection?.classList.toggle("hidden", !hasReasoningChoice);
    if (elements.reasoningGroup) {
      elements.reasoningGroup.style.setProperty(
        "--effort-height",
        `${effortTrackHeight(reasoningOptions.length)}px`,
      );
      elements.reasoningGroup.classList.toggle("is-fast", fastEnabled);
      elements.reasoningGroup.classList.toggle("is-dense", reasoningOptions.length >= 7);
      // 模型没有声明默认档且会话未设置时，滑轨不选中任何档位，等用户点选。
      elements.reasoningGroup.classList.toggle(
        "is-unset",
        !reasoningOptions.some((item) => item.value === effectiveReasoning),
      );
    }
    renderOptionGroup(
      effortStopsContainer(),
      reasoningOptions,
      currentReasoningValue,
      selectReasoning,
      "effort",
    );
    if (!effortDrag) {
      const selectedIndex = Math.max(
        0,
        reasoningOptions.findIndex((item) => item.value === currentReasoningValue),
      );
      setEffortProgress(effortProgress(selectedIndex, reasoningOptions.length));
    }

    if (!capabilities.runtimeConfig.model || (!directUnified && state.sessionRuntimeConfigSaving)) {
      modelPicker?.close(false);
      state.sessionRuntimeConfigView = "root";
    } else modelPicker?.render();
  }

  function focusLater(target) {
    const focus = () => target?.focus({ preventScroll: true });
    if (requestFrame) {
      requestFrame(focus);
    } else {
      focus();
    }
  }

  function open() {
    const session = selectedSession();
    if (
      !session
      || !canConfigure(session)
      || state.sessionRuntimeConfigSaving
    ) {
      return;
    }
    state.sessionRuntimeConfigOpen = true;
    state.sessionRuntimeConfigView = "root";
    state.sessionRuntimeConfigDraft = sessionRuntimeConfigFromSession(session);
    render(session);
    if (isUnifiedDirectMode(session) || runtimeLayout(session, state.sessionRuntimeConfigDraft).modelOnly) {
      openModelPicker();
      return;
    }
    focusLater(elements.modelButton);
  }

  function close(closeOptions = {}) {
    const wasOpen = state.sessionRuntimeConfigOpen;
    modelPicker?.close(false);
    disposeModelPicker();
    effortDrag = null;
    elements.reasoningGroup?.classList.remove("is-dragging");
    state.sessionRuntimeConfigOpen = false;
    state.sessionRuntimeConfigView = "root";
    state.sessionRuntimeConfigDraft = null;
    elements.button?.setAttribute("aria-expanded", "false");
    if (closeOptions.render !== false) {
      render(selectedSession());
    }
    if (wasOpen && closeOptions.restoreFocus) {
      focusLater(elements.button);
    }
  }

  function toggle() {
    if (state.sessionRuntimeConfigOpen) {
      close({ restoreFocus: true });
    } else {
      open();
    }
  }

  function showModelPanel() {
    const session = selectedSession();
    if (
      !state.sessionRuntimeConfigOpen
      || !capabilitiesFor(session).runtimeConfig.model
      || state.sessionRuntimeConfigSaving
    ) {
      return;
    }
    openModelPicker();
  }

  function toggleFast() {
    const draft = draftForSelectedSession();
    if (!draft || state.sessionRuntimeConfigSaving) {
      return;
    }
    selectServiceTier(draft.serviceTier === "fast" ? "" : "fast");
  }

  function effortIndexFromPointer(event) {
    const track = elements.reasoningGroup;
    const count = currentReasoningOptions.length;
    if (!track || count <= 0) {
      return null;
    }
    const rect = track.getBoundingClientRect();
    const height = effortTrackHeight(count);
    // 与 CSS 中滑块圆心的可活动范围一致：两端各留半个滑块再加 2px。
    const inset = (height - 6) / 2 + 2;
    const usable = Math.max(1, rect.width - inset * 2);
    const progress = Math.min(1, Math.max(0, (event.clientX - rect.left - inset) / usable));
    const index = count <= 1 ? 0 : Math.round(progress * (count - 1));
    return { progress, index };
  }

  function handleEffortPointerDown(event) {
    if (
      state.sessionRuntimeConfigSaving
      || event.button !== 0
      || currentReasoningOptions.length <= 1
    ) {
      return;
    }
    const position = effortIndexFromPointer(event);
    if (!position) {
      return;
    }
    event.preventDefault();
    effortDrag = { pointerId: event.pointerId, index: position.index };
    elements.reasoningGroup.setPointerCapture?.(event.pointerId);
    elements.reasoningGroup.classList.add("is-dragging");
    setEffortProgress(position.progress, position.index);
  }

  function handleEffortPointerMove(event) {
    if (!effortDrag || event.pointerId !== effortDrag.pointerId) {
      return;
    }
    const position = effortIndexFromPointer(event);
    if (!position) {
      return;
    }
    effortDrag.index = position.index;
    setEffortProgress(position.progress, position.index);
  }

  function finishEffortDrag(event, commit) {
    if (!effortDrag || event.pointerId !== effortDrag.pointerId) {
      return;
    }
    const { index } = effortDrag;
    effortDrag = null;
    elements.reasoningGroup.releasePointerCapture?.(event.pointerId);
    elements.reasoningGroup.classList.remove("is-dragging");
    const option = currentReasoningOptions[index];
    if (commit && option && option.value !== currentReasoningValue) {
      selectReasoning(option.value);
      return;
    }
    // 未改变档位或取消拖动时回到当前档位并恢复标题。
    render(selectedSession());
  }

  function showRootPanel() {
    if (!state.sessionRuntimeConfigOpen) {
      return;
    }
    modelPicker?.close(false);
    state.sessionRuntimeConfigView = "root";
    render(selectedSession());
    focusLater(elements.modelButton);
  }

  function selectModel(modelId) {
    const session = selectedSession();
    const currentDraft = draftForSelectedSession();
    if (
      !session
      || !capabilitiesFor(session).runtimeConfig.model
      || !currentDraft
      || state.sessionRuntimeConfigSaving
    ) {
      return;
    }
    const models = sessionModels(session);
    const nextDraft = {
      ...currentDraft,
      model: String(modelId || ""),
    };
    const wasModelOnly = runtimeLayout(session, currentDraft).modelOnly;
    const directUnified = isUnifiedDirectMode(session);
    if (!directUnified) {
      state.sessionRuntimeConfigView = "root";
    }
    void save(normalizedDraft(
      nextDraft,
      activeModel(models, nextDraft, sessionCatalog(session)),
    )).then(() => {
      // 只能选模型时选完即关闭；带推理强度/快速模式时保持打开方便接着调强度。
      if (
        (wasModelOnly || directUnified)
        && state.sessionRuntimeConfigOpen
        && runtimeLayout(selectedSession(), draftForSelectedSession()).modelOnly
      ) {
        close({ restoreFocus: true });
      }
    });
    if (!directUnified) {
      focusLater(wasModelOnly ? elements.button : elements.modelButton);
    }
  }

  function selectServiceTier(serviceTier) {
    const session = selectedSession();
    const currentDraft = draftForSelectedSession();
    if (
      !session
      || !capabilitiesFor(session).runtimeConfig.serviceTier
      || !currentDraft
      || state.sessionRuntimeConfigSaving
    ) {
      return;
    }
    const models = sessionModels(session);
    void save(normalizedDraft({
      ...currentDraft,
      serviceTier: serviceTier === "fast" ? "fast" : "",
    }, activeModel(models, currentDraft, sessionCatalog(session))));
  }

  function selectReasoning(reasoningEffort) {
    const session = selectedSession();
    const currentDraft = draftForSelectedSession();
    if (
      !session
      || !capabilitiesFor(session).runtimeConfig.reasoningEffort
      || !currentDraft
      || state.sessionRuntimeConfigSaving
    ) {
      return;
    }
    if (String(reasoningEffort || "") === currentReasoningValue) {
      render(session);
      return;
    }
    const models = sessionModels(session);
    void save(normalizedDraft({
      ...currentDraft,
      reasoningEffort: String(reasoningEffort || ""),
    }, activeModel(models, currentDraft, sessionCatalog(session))));
  }

  async function save(nextDraft) {
    const session = selectedSession();
    if (
      !session
      || !canConfigure(session)
      || state.sessionRuntimeConfigSaving
      || nextDraft?.sessionId !== session.id
    ) {
      return;
    }
    const currentDraft = draftForSelectedSession();
    if (configsEqual(currentDraft, nextDraft)) {
      render(session);
      return;
    }

    if (typeof saveDraft === "function") {
      // 新建表单只保存草稿，不修改已选会话。
      saveDraft({ ...nextDraft });
      state.sessionRuntimeConfigDraft = sessionRuntimeConfigFromSession(selectedSession());
      render(selectedSession());
      return;
    }

    const confirmedRuntimeFields = {
      modelOverride: session.modelOverride,
      reasoningEffort: session.reasoningEffort,
      serviceTier: session.serviceTier,
    };
    state.sessionRuntimeConfigSaving = true;
    state.sessionRuntimeConfigDraft = { ...nextDraft };
    // 保存开始就同步发送按钮，避免确认回包前按 Enter 提交旧配置。
    renderShell();

    try {
      const result = await requestJson(
        `/sessions/${encodeURIComponent(session.id)}/runtime-config`,
        {
          method: "POST",
          body: JSON.stringify(providerRuntimeConfigRequest(
            capabilitiesFor(session),
            nextDraft,
          )),
        },
      );
      if (!result.session?.id) {
        throw new Error(t("会话配置响应无效"));
      }
      upsertSession(result.session);
      if (session.provider === "pi-agent") notify(t("已保存，下次继续对话时生效；当前任务不变。"), "success");
    } catch (error) {
      const latestSession = state.sessions.find((item) => item.id === session.id) || session;
      upsertSession({
        ...latestSession,
        ...confirmedRuntimeFields,
      });
      notify(
        error instanceof Error ? error.message : t("会话配置保存失败"),
        "risk",
      );
    } finally {
      state.sessionRuntimeConfigSaving = false;
      if (
        state.sessionRuntimeConfigOpen
        && state.selectedSessionId === session.id
      ) {
        // 归一化后的配置以 Gateway 回包为准。
        state.sessionRuntimeConfigDraft = sessionRuntimeConfigFromSession(selectedSession());
      } else {
        state.sessionRuntimeConfigDraft = null;
      }
      renderShell();
    }
  }

  function handleRadioGroupKeydown(event) {
    if (state.sessionRuntimeConfigSaving) {
      return false;
    }
    const group = event.currentTarget;
    const currentButton = event.target?.closest?.('[role="radio"]');
    if (!currentButton || !group.contains(currentButton)) {
      return false;
    }
    const buttons = [...group.querySelectorAll('[role="radio"]:not(:disabled)')];
    const currentIndex = buttons.indexOf(currentButton);
    const nextIndex = runtimeConfigRadioTargetIndex(
      event.key,
      currentIndex,
      buttons.length,
    );
    if (nextIndex === null) {
      return false;
    }
    event.preventDefault();
    const nextButton = buttons[nextIndex];
    nextButton.focus({ preventScroll: true });
    if (nextButton.getAttribute("aria-checked") !== "true") {
      nextButton.click();
    }
    return true;
  }

  function handlePointerDown(event) {
    if (
      state.sessionRuntimeConfigOpen
      && !elements.popover.contains(event.target)
      && !modelPickerPopover?.contains(event.target)
      && !elements.button.contains(event.target)
    ) {
      close();
      return true;
    }
    return false;
  }

  function handleEscape(event) {
    if (event.key !== "Escape" || !state.sessionRuntimeConfigOpen) {
      return false;
    }
    if (modelPickerPopover && !modelPickerPopover.hidden
      && !isUnifiedDirectMode(selectedSession())
      && !runtimeLayout(selectedSession(), draftForSelectedSession()).modelOnly) {
      event.preventDefault?.();
      event.stopPropagation?.();
      showRootPanel();
      return true;
    }
    close({ restoreFocus: true });
    return true;
  }

  function handleScroll(event) {
    if (
      !state.sessionRuntimeConfigOpen
      || !shouldCloseRuntimeConfigForScroll(elements.popover, event.target)
      || modelPickerPopover?.contains(event.target)
    ) {
      return false;
    }
    close();
    return true;
  }

  elements.button?.addEventListener("click", toggle);
  elements.modelButton?.addEventListener("click", showModelPanel);
  elements.fastToggle?.addEventListener("click", toggleFast);
  elements.reasoningGroup?.addEventListener("keydown", handleRadioGroupKeydown);
  elements.reasoningGroup?.addEventListener("pointerdown", handleEffortPointerDown);
  elements.reasoningGroup?.addEventListener("pointermove", handleEffortPointerMove);
  elements.reasoningGroup?.addEventListener("pointerup", (event) => finishEffortDrag(event, true));
  elements.reasoningGroup?.addEventListener("pointercancel", (event) => finishEffortDrag(event, false));
  function handleModelEntryKeydown(event) {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    if (!state.sessionRuntimeConfigOpen) open();
    else showModelPanel();
  }
  elements.modelButton?.addEventListener("keydown", handleModelEntryKeydown);
  elements.button?.addEventListener("keydown", handleModelEntryKeydown);

  return {
    close,
    handleEscape,
    handlePointerDown,
    handleScroll,
    render,
    toggle,
  };
}
