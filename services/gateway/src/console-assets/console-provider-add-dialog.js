import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

export const PROVIDER_ADD_TYPES = Object.freeze([
  "codex",
  "openai-compatible",
  "claude-code",
  "pi-agent",
  "deepseek-harness",
  "antigravity",
  "deveco-code",
  "codex-import",
]);

function providerAddErrorMessage(error) {
  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return t("创建 Provider 失败，请重试。");
}

export function createConsoleProviderAddDialogController(options) {
  const {
    elements,
    onSelect,
    onSuccess = () => {},
    onOpen = () => {},
    onClose = () => {},
  } = options;
  const optionButtons = [...elements.options.querySelectorAll("[data-provider-type]")];
  let openState = false;
  let loading = false;

  function setStatus(message = "", tone = "") {
    elements.status.textContent = message;
    elements.status.setAttribute("data-tone", tone);
  }

  function renderBusyState() {
    elements.dialog.setAttribute("aria-busy", loading ? "true" : "false");
    elements.closeButton.disabled = loading;
    elements.cancelButton.disabled = loading;
    for (const button of optionButtons) {
      button.disabled = loading;
    }
    if (loading) {
      setStatus(t("正在创建 Provider…"));
    }
  }

  function open() {
    if (openState || loading || elements.trigger.disabled) {
      return false;
    }
    openState = true;
    elements.trigger.setAttribute("aria-expanded", "true");
    onOpen();
    setStatus();
    elements.dialog.classList.remove("hidden");
    elements.dialog.setAttribute("aria-hidden", "false");
    optionButtons.find((button) => !button.disabled)?.focus({ preventScroll: true });
    return true;
  }

  function close(closeOptions = {}) {
    if (loading && !closeOptions.force) {
      return false;
    }
    const wasOpen = openState;
    openState = false;
    elements.trigger.setAttribute("aria-expanded", "false");
    if (wasOpen) onClose();
    elements.dialog.classList.add("hidden");
    elements.dialog.setAttribute("aria-hidden", "true");
    setStatus();
    if (wasOpen && closeOptions.restoreFocus !== false) {
      elements.trigger.focus({ preventScroll: true });
    }
    return wasOpen;
  }

  async function select(type) {
    const normalizedType = String(type || "");
    if (!openState || loading || !PROVIDER_ADD_TYPES.includes(normalizedType)) {
      return false;
    }
    loading = true;
    renderBusyState();
    try {
      const result = await onSelect(normalizedType);
      loading = false;
      renderBusyState();
      close({ restoreFocus: true });
      onSuccess(result, normalizedType);
      return true;
    } catch (error) {
      loading = false;
      renderBusyState();
      setStatus(providerAddErrorMessage(error), "risk");
      optionButtons.find((button) => !button.disabled)?.focus({ preventScroll: true });
      return false;
    }
  }

  function handleTriggerClick() {
    open();
  }

  function handleCloseClick() {
    close({ restoreFocus: true });
  }

  function handleKeydown(event) {
    if (event.key !== "Escape" || !openState || loading) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    close({ restoreFocus: true });
  }

  const optionListeners = optionButtons.map((button) => {
    const listener = () => {
      void select(button.dataset.providerType);
    };
    button.addEventListener("click", listener);
    return { button, listener };
  });
  elements.trigger.addEventListener("click", handleTriggerClick);
  elements.closeButton.addEventListener("click", handleCloseClick);
  elements.cancelButton.addEventListener("click", handleCloseClick);
  elements.dialog.addEventListener("keydown", handleKeydown);
  elements.dialog.setAttribute("aria-hidden", "true");
  elements.trigger.setAttribute("aria-expanded", "false");
  elements.dialog.setAttribute("aria-busy", "false");

  function dispose() {
    loading = false;
    close({ force: true, restoreFocus: false });
    elements.trigger.removeEventListener("click", handleTriggerClick);
    elements.closeButton.removeEventListener("click", handleCloseClick);
    elements.cancelButton.removeEventListener("click", handleCloseClick);
    elements.dialog.removeEventListener("keydown", handleKeydown);
    for (const { button, listener } of optionListeners) {
      button.removeEventListener("click", listener);
    }
  }

  return {
    close,
    dispose,
    open,
    select,
  };
}
