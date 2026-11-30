/**
 * 统一浮层（Modal / Dialog / Popover / ESC 栈）交互管理，避免各模块关闭与焦点归还行为割裂。
 */

function isFocusableTarget(target) {
  return Boolean(target && target.isConnected !== false && typeof target.focus === "function");
}

export function restoreOverlayFocus(target) {
  if (!isFocusableTarget(target)) return;
  const focusNow = () => {
    if (isFocusableTarget(target)) {
      target.focus({ preventScroll: true });
    }
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(focusNow);
  } else {
    focusNow();
  }
}

/**
 * 为原生 <dialog> 绑定遮罩点击关闭；拖拽文本滑出弹窗边缘时不误关闭。
 */
export function bindNativeDialogBackdrop(dialog, onDismiss, { canDismiss = () => true } = {}) {
  if (!dialog || typeof dialog.addEventListener !== "function") {
    return () => {};
  }
  let pointerStartedOnBackdrop = false;

  const isInsideDialogBox = (event) => {
    if (typeof dialog.getBoundingClientRect !== "function") return false;
    const rect = dialog.getBoundingClientRect();
    if (!rect.width && !rect.height) return false;
    return (
      event.clientX >= rect.left
      && event.clientX <= rect.right
      && event.clientY >= rect.top
      && event.clientY <= rect.bottom
    );
  };

  const onPointerDown = (event) => {
    pointerStartedOnBackdrop = event.target === dialog && !isInsideDialogBox(event);
  };

  const onClick = (event) => {
    const clickedBackdrop = event.target === dialog && !isInsideDialogBox(event);
    const shouldClose = pointerStartedOnBackdrop && clickedBackdrop;
    pointerStartedOnBackdrop = false;
    if (shouldClose && canDismiss()) {
      onDismiss?.(event);
    }
  };

  dialog.addEventListener("pointerdown", onPointerDown);
  dialog.addEventListener("click", onClick);
  return () => {
    dialog.removeEventListener("pointerdown", onPointerDown);
    dialog.removeEventListener("click", onClick);
  };
}

/**
 * 为标准弹出菜单（button[aria-haspopup="menu"] + [role="menu"]）绑定统一开关、外部点击、ESC 与键盘导航。
 */
export function bindMenuPopover({
  trigger,
  menu,
  documentRef = globalThis.document,
  onOpen,
  onClose,
  closeOnSelect = true,
} = {}) {
  if (!trigger || !menu) {
    return { open: () => {}, close: () => {}, isOpen: () => false, dispose: () => {} };
  }
  let openState = !menu.hidden;

  function sync(next, { restoreFocus = false } = {}) {
    const target = Boolean(next);
    if (openState === target && menu.hidden === !target) return;
    openState = target;
    menu.hidden = !openState;
    trigger.setAttribute("aria-expanded", String(openState));
    if (openState) {
      onOpen?.();
      const firstItem = menu.querySelector('button:not([disabled]), [role="menuitem"]:not([disabled])');
      firstItem?.focus?.({ preventScroll: true });
    } else {
      onClose?.();
      if (restoreFocus) {
        restoreOverlayFocus(trigger);
      }
    }
  }

  function handleTriggerClick(event) {
    event.preventDefault();
    event.stopPropagation();
    sync(!openState, { restoreFocus: false });
  }

  function handleMenuClick(event) {
    if (!closeOnSelect) return;
    const item = event.target?.closest?.('button:not([disabled]), [role="menuitem"]:not([disabled])');
    if (item && menu.contains(item)) {
      sync(false, { restoreFocus: false });
    }
  }

  function handleDocumentPointerDown(event) {
    if (!openState) return;
    const target = event.target;
    if (trigger.contains?.(target) || menu.contains?.(target)) return;
    sync(false, { restoreFocus: false });
  }

  function handleKeydown(event) {
    if (!openState) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      sync(false, { restoreFocus: true });
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const items = [...menu.querySelectorAll('button:not([disabled]), [role="menuitem"]:not([disabled])')];
      if (!items.length) return;
      event.preventDefault();
      const idx = items.indexOf(documentRef?.activeElement);
      const offset = event.key === "ArrowDown" ? 1 : -1;
      const nextIdx = idx < 0 ? 0 : (idx + offset + items.length) % items.length;
      items[nextIdx]?.focus?.({ preventScroll: true });
    }
  }

  trigger.addEventListener("click", handleTriggerClick);
  menu.addEventListener("click", handleMenuClick);
  documentRef?.addEventListener?.("pointerdown", handleDocumentPointerDown);
  documentRef?.addEventListener?.("keydown", handleKeydown);
  trigger.setAttribute("aria-expanded", String(openState));

  return {
    open: () => sync(true),
    close: (options) => sync(false, options),
    isOpen: () => openState,
    dispose() {
      trigger.removeEventListener("click", handleTriggerClick);
      menu.removeEventListener("click", handleMenuClick);
      documentRef?.removeEventListener?.("pointerdown", handleDocumentPointerDown);
      documentRef?.removeEventListener?.("keydown", handleKeydown);
    },
  };
}

const escapeRegistry = new WeakMap();

/**
 * 注册可由 Escape 关闭的浮层（按 priority 与注册倒序，仅关闭最顶层激活浮层）。
 */
export function registerEscapeLayer({
  isOpen,
  close,
  priority = 0,
  documentRef = globalThis.document,
} = {}) {
  if (!documentRef || typeof isOpen !== "function" || typeof close !== "function") {
    return () => {};
  }
  let state = escapeRegistry.get(documentRef);
  if (!state) {
    let seq = 0;
    const layers = [];
    const onKeydown = (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const active = layers
        .filter((item) => {
          try {
            return Boolean(item.isOpen());
          } catch {
            return false;
          }
        })
        .sort((a, b) => (b.priority - a.priority) || (b.order - a.order));
      const top = active[0];
      if (!top) return;
      event.preventDefault();
      top.close(event);
    };
    documentRef.addEventListener("keydown", onKeydown);
    state = { layers, nextOrder: () => ++seq, onKeydown };
    escapeRegistry.set(documentRef, state);
  }
  const entry = { isOpen, close, priority, order: state.nextOrder() };
  state.layers.push(entry);
  return () => {
    const index = state.layers.indexOf(entry);
    if (index >= 0) state.layers.splice(index, 1);
  };
}
