/** 来源按钮按 ID 复用，搜索和加载状态更新不打断焦点或横向滚动。 */
export function createExtensionSourceSwitcher({ root, onSelect, runtimeLabel, emptyLabel }) {
  const buttons = new Map();
  let busy = false;
  let selectedId = "";
  let order = [];
  const empty = root.ownerDocument.createElement("span");
  empty.className = "subtle";

  root.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-extension-source]");
    const id = button?.dataset.extensionSource;
    if (!busy && buttons.get(id) === button && id !== selectedId) onSelect(id);
  });
  root.addEventListener("keydown", (event) => {
    const button = event.target.closest?.("[data-extension-source]");
    const index = order.indexOf(button?.dataset.extensionSource);
    if (index < 0 || !order.length) return;
    const next = event.key === "Home" ? 0 : event.key === "End" ? order.length - 1
      : event.key === "ArrowRight" ? (index + 1) % order.length
        : event.key === "ArrowLeft" ? (index + order.length - 1) % order.length : -1;
    if (next < 0) return;
    event.preventDefault();
    // 浏览来源不自动请求，Enter/空格确认后才切换，避免连续按键产生加载。
    const target = buttons.get(order[next]);
    for (const item of buttons.values()) item.tabIndex = item === target ? 0 : -1;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
  });

  return {
    render(sources, currentId, loading) {
      selectedId = currentId;
      busy = loading;
      root.setAttribute("aria-busy", String(loading));
      const nextOrder = sources.map((source) => source.sourceId);
      const ids = new Set(nextOrder);
      const lostFocus = [...buttons].some(([id, button]) => !ids.has(id) && button === root.ownerDocument.activeElement);
      for (const [id, button] of buttons) {
        if (!ids.has(id)) { button.remove(); buttons.delete(id); }
      }
      for (const source of sources) {
        let button = buttons.get(source.sourceId);
        if (!button) {
          button = root.ownerDocument.createElement("button");
          button.type = "button";
          button.className = "extension-source-button";
          button.dataset.extensionSource = source.sourceId;
          buttons.set(source.sourceId, button);
        }
        if (button.textContent !== source.displayName) button.textContent = source.displayName;
        button.title = `${source.displayName} · ${runtimeLabel(source.runtimeType)}`;
        button.setAttribute("aria-pressed", String(source.sourceId === currentId));
        button.setAttribute("aria-disabled", String(loading));
        button.tabIndex = source.sourceId === currentId ? 0 : -1;
      }
      if (nextOrder.length !== order.length || nextOrder.some((id, index) => id !== order[index])) {
        for (const id of nextOrder) root.append(buttons.get(id));
      }
      order = nextOrder;
      empty.textContent = emptyLabel();
      if (!sources.length) root.append(empty);
      else empty.remove();
      if (lostFocus) buttons.get(currentId)?.focus({ preventScroll: true });
    },
  };
}
