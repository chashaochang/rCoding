export function createTopbarStatusController({
  document = globalThis.document,
  trigger,
  panel,
  onOpen,
} = {}) {
  let open = false;

  function containsTarget(target) {
    try {
      return trigger.contains(target) || panel.contains(target);
    } catch {
      return false;
    }
  }

  function sync() {
    // 所有宽度都由用户展开，窗口变宽不再把完整监控移到导航栏。
    panel.classList.toggle("is-open", open);
    trigger.setAttribute("aria-expanded", open ? "true" : "false");
    panel.setAttribute("aria-hidden", open ? "false" : "true");
  }

  function setOpen(value, { restoreFocus = false } = {}) {
    open = Boolean(value);
    if (open) {
      onOpen?.();
    }
    sync();
    if (restoreFocus) {
      trigger.focus();
    }
  }

  function close(options) {
    setOpen(false, options);
  }

  function handleTriggerClick(event) {
    event.preventDefault();
    setOpen(!open);
  }

  function handleDocumentPointerDown(event) {
    if (open && !containsTarget(event.target)) {
      close();
    }
  }

  function handleDocumentKeyDown(event) {
    if (event.key !== "Escape" || !open) {
      return;
    }
    event.preventDefault();
    close({ restoreFocus: true });
  }

  trigger.addEventListener("click", handleTriggerClick);
  document.addEventListener("pointerdown", handleDocumentPointerDown);
  document.addEventListener("keydown", handleDocumentKeyDown);
  sync();

  return {
    close,
    setOpen,
    destroy() {
      open = false;
      sync();
      trigger.removeEventListener("click", handleTriggerClick);
      document.removeEventListener("pointerdown", handleDocumentPointerDown);
      document.removeEventListener("keydown", handleDocumentKeyDown);
    },
  };
}
