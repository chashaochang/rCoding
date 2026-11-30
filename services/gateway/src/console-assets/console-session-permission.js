import { isAssistantSession } from "./console-session-type.js?v=console-information-architecture-20260921-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-console-whitespace-20261019-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";
import {
  providerPermissionModes,
  providerRuntimeConfigRequest,
  resolveConsoleProviderCapabilities,
} from "./console-provider-capabilities.js?v=console-provider-capabilities-20260912-schedule-recovery-20261020-handoff-20261119-antigravity-20261123-capabilities-deveco-code-20261126";
import { getConsoleLocale, t, tf } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export const SESSION_PERMISSION_OPTIONS = [
  {
    value: "ask",
    label: "请求批准",
    subtitle: "编辑外部文件和使用网络时询问",
  },
  {
    value: "auto",
    label: "帮我批准",
    subtitle: "风险操作由 AI 助手自动审查",
  },
  {
    value: "full",
    label: "完全访问",
    subtitle: "可访问网络和服务器上的文件",
  },
];

export function sessionPermissionOptions(session, capabilities) {
  const allowed = new Set(providerPermissionModes(capabilities || session));
  return SESSION_PERMISSION_OPTIONS.filter((item) => allowed.has(item.value));
}

export function normalizeSessionPermissionMode(value, session, capabilities) {
  const options = sessionPermissionOptions(session, capabilities);
  return options.some((item) => item.value === value)
    ? value
    : options[0]?.value || "";
}

export function sessionPermissionLabel(value, session, capabilities) {
  const normalized = normalizeSessionPermissionMode(value, session, capabilities);
  return t(SESSION_PERMISSION_OPTIONS.find((item) => item.value === normalized)?.label
    || "权限");
}

export function createConsoleSessionPermissionController(options) {
  const {
    state,
    elements,
    getSelectedSession,
    getProviderCapabilities,
    requestJson,
    saveDraft = null,
    upsertSession,
    notify,
    renderShell,
    documentRef = globalThis.document,
  } = options;

  function selectedSession() {
    return getSelectedSession?.() || null;
  }

  function capabilitiesFor(session) {
    return resolveConsoleProviderCapabilities(
      getProviderCapabilities?.(session) || session,
    );
  }

  function close(closeOptions = {}) {
    const wasOpen = state.sessionPermissionOpen;
    state.sessionPermissionOpen = false;
    elements.popover?.classList.add("hidden");
    elements.popover?.setAttribute("aria-hidden", "true");
    elements.button?.setAttribute("aria-expanded", "false");
    if (wasOpen && closeOptions.restoreFocus) {
      elements.button?.focus({ preventScroll: true });
    }
  }

  function render(session = selectedSession()) {
    if (!elements.button) {
      return;
    }
    const assistant = isAssistantSession(session);
    const capabilities = capabilitiesFor(session);
    const permissionOptions = sessionPermissionOptions(session, capabilities);
    const available = Boolean(session && !assistant && permissionOptions.length > 0);
    if (!available) {
      close();
    }

    const permissionMode = normalizeSessionPermissionMode(
      session?.permissionMode,
      session,
      capabilities,
    );
    const label = sessionPermissionLabel(permissionMode, session, capabilities);
    elements.label.textContent = available ? label : t("权限");
    for (const mode of ["ask", "auto", "full"]) {
      elements.button.classList.toggle(`is-${mode}`, available && permissionMode === mode);
    }
    elements.button.classList.toggle("hidden", !available);
    elements.button.disabled = !available || state.sessionPermissionSaving;
    elements.button.title = available
      ? tf("权限模式：{mode}", { mode: label })
      : t("当前 Provider 不支持会话权限设置");
    elements.button.setAttribute("aria-label", elements.button.title);
    elements.button.setAttribute(
      "aria-busy",
      state.sessionPermissionSaving ? "true" : "false",
    );
    const open = available && state.sessionPermissionOpen;
    elements.button.setAttribute("aria-expanded", open ? "true" : "false");
    elements.popover.classList.toggle("hidden", !open);
    elements.popover.setAttribute("aria-hidden", open ? "false" : "true");
    if (!open) {
      return;
    }

    const optionKey = `${getConsoleLocale()}:${session.provider}:${permissionMode}:${permissionOptions.map((item) => item.value).join(",")}:${state.sessionPermissionSaving ? "saving" : "ready"}`;
    if (elements.options.dataset.permissionKey === optionKey) {
      return;
    }
    elements.options.replaceChildren();
    for (const item of permissionOptions) {
      const selected = item.value === permissionMode;
      const button = documentRef.createElement("button");
      button.type = "button";
      button.className = "session-permission-option";
      button.dataset.permissionMode = item.value;
      button.setAttribute("role", "radio");
      button.setAttribute("aria-checked", selected ? "true" : "false");
      button.disabled = state.sessionPermissionSaving;

      const copy = documentRef.createElement("span");
      copy.className = "session-permission-option-copy";
      const title = documentRef.createElement("strong");
      title.textContent = t(item.label);
      const subtitle = documentRef.createElement("span");
      subtitle.textContent = t(item.subtitle);
      copy.append(title, subtitle);
      button.append(copy);
      if (selected) {
        const check = documentRef.createElement("span");
        check.className = "session-permission-check";
        check.textContent = "✓";
        check.setAttribute("aria-hidden", "true");
        button.append(check);
      }
      button.addEventListener("click", () => {
        void save(item.value);
      });
      elements.options.append(button);
    }
    elements.options.dataset.permissionKey = optionKey;
  }

  function toggle() {
    const session = selectedSession();
    const capabilities = capabilitiesFor(session);
    if (
      !session
      || isAssistantSession(session)
      || sessionPermissionOptions(session, capabilities).length === 0
      || state.sessionPermissionSaving
    ) {
      return;
    }
    state.sessionPermissionOpen = !state.sessionPermissionOpen;
    render(session);
    if (state.sessionPermissionOpen) {
      elements.options.querySelector('[aria-checked="true"]')?.focus({
        preventScroll: true,
      });
    }
  }

  async function save(permissionMode) {
    const session = selectedSession();
    if (!session || state.sessionPermissionSaving) {
      return;
    }
    const capabilities = capabilitiesFor(session);
    const permissionOptions = sessionPermissionOptions(session, capabilities);
    if (permissionOptions.length === 0) {
      close();
      return;
    }
    const normalized = normalizeSessionPermissionMode(
      permissionMode,
      session,
      capabilities,
    );
    const storedPermissionMode = String(
      session.permissionMode || permissionOptions[0]?.value || "",
    );
    if (normalized === storedPermissionMode) {
      close({ restoreFocus: true });
      return;
    }

    if (typeof saveDraft === "function") {
      // 新建页只记录明确选择的权限，不请求已有会话的在线配置接口。
      saveDraft({ permissionMode: normalized });
      close({ restoreFocus: true });
      return;
    }

    state.sessionPermissionSaving = true;
    render(session);
    try {
      const result = await requestJson(
        `/sessions/${encodeURIComponent(session.id)}/runtime-config`,
        {
          method: "POST",
          body: JSON.stringify({
            ...providerRuntimeConfigRequest(capabilities, {
              model: session.modelOverride,
              reasoningEffort: session.reasoningEffort,
              serviceTier: session.serviceTier,
            }),
            permissionMode: normalized,
          }),
        },
      );
      if (!result.session?.id) {
        throw new Error(t("权限配置响应无效"));
      }
      // 必须由回包明确确认，避免后端未应用 permissionMode 时仍提示保存成功。
      if (result.session.permissionMode !== normalized) {
        throw new Error(t("Gateway 未确认权限更新，请升级或重启 Gateway 后重试"));
      }
      upsertSession(result.session);
      notify(t("权限已保存，将在下一轮任务生效。"));
      close({ restoreFocus: true });
    } catch (error) {
      notify(error instanceof Error ? error.message : t("权限保存失败"), "risk");
    } finally {
      state.sessionPermissionSaving = false;
      renderShell();
    }
  }

  function handlePointerDown(event) {
    if (
      state.sessionPermissionOpen
      && !elements.popover.contains(event.target)
      && !elements.button.contains(event.target)
    ) {
      close();
      return true;
    }
    return false;
  }

  function handleEscape(event) {
    if (event.key !== "Escape" || !state.sessionPermissionOpen) {
      return false;
    }
    close({ restoreFocus: true });
    return true;
  }

  function handleScroll(event) {
    if (!state.sessionPermissionOpen || elements.popover.contains(event.target)) {
      return false;
    }
    close();
    return true;
  }

  elements.button?.addEventListener("click", toggle);

  return {
    close,
    handleEscape,
    handlePointerDown,
    handleScroll,
    render,
    toggle,
  };
}
