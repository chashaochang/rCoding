const ROW_SELECTOR = ".session-list-row, .session-hidden-row";

/** 列表统一委托交互：长按最多一个计时器，滚动和移动都不触发操作。 */
export function bindConsoleSessionListMenu(list, openMenu) {
  let pending = null;
  let heldRow = null;
  const rowFor = (event) => event.target?.closest?.(ROW_SELECTOR);
  const cancel = () => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
  };
  const open = (row) => {
    const button = row?.querySelector(".session-list-action-button");
    if (!button || button.disabled || !list.contains(row)) return false;
    // 部分触屏会在长按后再发 contextmenu，不能让第二次事件关闭刚打开的菜单。
    if (button.getAttribute("aria-expanded") !== "true") {
      openMenu(button.dataset.sessionMenuId, button);
    }
    return button.getAttribute("aria-expanded") === "true";
  };

  list.addEventListener("pointerdown", (event) => {
    cancel();
    heldRow = null;
    if (!event.isPrimary || event.button !== 0 || !["touch", "pen"].includes(event.pointerType)) return;
    const row = rowFor(event);
    if (!row || event.target.closest(".session-list-action-button")) return;
    const press = { row, pointerId: event.pointerId, x: event.clientX, y: event.clientY, timer: 0 };
    press.timer = setTimeout(() => {
      pending = null;
      if (open(row)) heldRow = row;
    }, 500);
    pending = press;
  }, { passive: true });
  list.addEventListener("pointermove", (event) => {
    if (pending && event.pointerId === pending.pointerId
      && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) > 8) cancel();
  }, { passive: true });
  list.addEventListener("pointerup", cancel, { passive: true });
  list.addEventListener("pointercancel", () => {
    cancel();
    heldRow = null;
  }, { passive: true });
  list.ownerDocument.addEventListener("scroll", cancel, { capture: true, passive: true });
  list.addEventListener("click", (event) => {
    // 长按松手产生的兼容 click 不能再打开会话；下一次 pointerdown 会恢复普通点按。
    if (heldRow && rowFor(event) === heldRow) {
      event.preventDefault();
      event.stopImmediatePropagation();
      heldRow = null;
    }
  }, true);
  list.addEventListener("contextmenu", (event) => {
    const row = rowFor(event);
    // 原生长按菜单可能早于500ms计时器，仍需吞掉松手后的兼容 click。
    const touchHold = pending?.row === row || ["touch", "pen"].includes(event.pointerType);
    cancel();
    if (open(row)) {
      if (touchHold) heldRow = row;
      event.preventDefault();
    }
  });
  list.addEventListener("keydown", (event) => {
    cancel();
    heldRow = null;
    if ((event.key === "ContextMenu" || (event.shiftKey && event.key === "F10"))
      && open(rowFor(event))) event.preventDefault();
  });
}

export function sessionListMenuReturnTarget(anchor) {
  return anchor?.closest(ROW_SELECTOR)?.querySelector(".session-list-card, .session-hidden-content") || anchor;
}
