import { t } from "./console-i18n.js?v=console-model-capabilities-20261006-provider-insights-20261007-default-model-20261007-console-workspace-git-20261008-console-file-download-20261008-console-runtime-config-20261009-extension-source-i18n-20261010-mcp-oauth-20261014-structured-questions-20261016-claude-user-extensions-20261016-dsh-token-20261016-gateway-space-update-20261019-schedule-provider-20261020-ilink-provider-20261020-schedule-recovery-20261020-ilink-onboarding-20261020-console-hierarchy-20261020-console-interactions-20261020-console-image-feedback-20261020-assistant-search-20261021-pi-direct-steer-20261028-pi-levels-20261028-create-draft-20261029-context-create-20261029-file-drawer-20261029-agent-metrics-20261102-antigravity-20261121";

function canFocus(element) {
  return Boolean(element?.isConnected !== false && typeof element?.focus === "function");
}

export function createConsoleConfirmDialogController({
  elements = {},
  documentRef = document,
  requestFrame = (callback) => requestAnimationFrame(callback),
  translate = t,
} = {}) {
  const {
    dialog,
    title,
    message,
    closeButton,
    cancelButton,
    confirmButton,
  } = elements;
  const ready = Boolean(
    dialog
    && title
    && message
    && closeButton
    && cancelButton
    && confirmButton,
  );
  let pendingResolve = null;
  let returnFocus = null;
  let disposed = false;

  function restoreTriggerFocus(target) {
    if (!canFocus(target)) return;
    requestFrame(() => {
      if (canFocus(target)) target.focus({ preventScroll: true });
    });
  }

  function close(result = false) {
    if (!ready) return;
    const resolve = pendingResolve;
    const focusTarget = returnFocus;
    pendingResolve = null;
    returnFocus = null;
    dialog.classList.add("hidden");
    dialog.setAttribute("aria-hidden", "true");
    documentRef.body?.classList?.remove("console-confirm-dialog-open");
    if (resolve) resolve(Boolean(result));
    restoreTriggerFocus(focusTarget);
  }

  function confirmAction({
    title: nextTitle,
    message: nextMessage = "",
    confirmLabel,
    cancelLabel,
    tone = "default",
    returnFocus: nextReturnFocus,
  } = {}) {
    if (!ready || disposed || pendingResolve) {
      return Promise.resolve(false);
    }
    title.textContent = String(nextTitle || translate("确认操作"));
    message.textContent = String(nextMessage || "");
    confirmButton.textContent = String(confirmLabel || translate("确认"));
    cancelButton.textContent = String(cancelLabel || translate("取消"));
    confirmButton.className = tone === "danger" ? "danger-button" : "primary-button";
    returnFocus = nextReturnFocus || documentRef.activeElement || null;
    dialog.classList.remove("hidden");
    dialog.setAttribute("aria-hidden", "false");
    documentRef.body?.classList?.add("console-confirm-dialog-open");
    const result = new Promise((resolve) => {
      pendingResolve = resolve;
    });
    requestFrame(() => {
      if (pendingResolve && canFocus(cancelButton)) {
        cancelButton.focus({ preventScroll: true });
      }
    });
    return result;
  }

  function handleConfirm() {
    close(true);
  }

  function handleCancel() {
    close(false);
  }

  function handleBackdrop(event) {
    if (event.target === dialog) close(false);
  }

  function handleKeydown(event) {
    if (!pendingResolve) return;
    if (event.key === "Tab") {
      // 统一确认层可叠在业务弹窗之上，循环边界时不能跳到底层控件。
      const buttons = [closeButton, cancelButton, confirmButton].filter(button => !button.disabled && canFocus(button));
      const current = buttons.indexOf(documentRef.activeElement);
      const backwards = event.shiftKey;
      if (buttons.length && (current < 0 || current === (backwards ? 0 : buttons.length - 1))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        buttons[backwards ? buttons.length - 1 : 0].focus({ preventScroll: true });
      }
      return;
    }
    if (event.key !== "Escape") return;
    event.preventDefault?.();
    // 统一确认层位于其他业务弹窗之上，避免一次 Escape 同时关闭底层弹窗。
    event.stopImmediatePropagation?.();
    close(false);
  }

  if (ready) {
    confirmButton.addEventListener("click", handleConfirm);
    cancelButton.addEventListener("click", handleCancel);
    closeButton.addEventListener("click", handleCancel);
    dialog.addEventListener("click", handleBackdrop);
    documentRef.addEventListener("keydown", handleKeydown);
    dialog.setAttribute("aria-hidden", "true");
  }

  return {
    confirmAction,
    close,
    dispose() {
      if (disposed) return;
      disposed = true;
      close(false);
      if (!ready) return;
      confirmButton.removeEventListener("click", handleConfirm);
      cancelButton.removeEventListener("click", handleCancel);
      closeButton.removeEventListener("click", handleCancel);
      dialog.removeEventListener("click", handleBackdrop);
      documentRef.removeEventListener("keydown", handleKeydown);
    },
  };
}
