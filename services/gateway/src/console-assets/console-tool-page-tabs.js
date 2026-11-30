/** 管理页只切换现有节点；不重建表单、绑定面板或请求控制器。 */
export function createToolPageTabs({ root, initialTab, onChange }) {
  const tabs = Array.from(root?.querySelectorAll("[data-tool-tab]") || []);
  const panels = Array.from(root?.querySelectorAll("[data-tool-panel]") || []);
  let current = "";

  function select(name, { focus = false, notify = true } = {}) {
    const tab = tabs.find((item) => item.dataset.toolTab === name && !item.disabled);
    if (!tab) return false;
    const changed = current !== name;
    current = name;
    for (const item of tabs) {
      const active = item === tab;
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
      item.classList.toggle("active", active);
    }
    for (const panel of panels) {
      panel.hidden = panel.dataset.toolPanel !== name;
    }
    if (focus) tab.focus({ preventScroll: true });
    if (changed && notify) onChange?.(name);
    return true;
  }

  const listeners = tabs.map((tab) => {
    const click = () => select(tab.dataset.toolTab);
    const keydown = (event) => {
      const available = tabs.filter((item) => !item.disabled);
      const index = available.indexOf(tab);
      const vertical = tab.parentElement?.getAttribute("aria-orientation") === "vertical";
      const previous = vertical ? "ArrowUp" : "ArrowLeft";
      const next = vertical ? "ArrowDown" : "ArrowRight";
      const target = event.key === "Home" ? 0 : event.key === "End" ? available.length - 1
        : event.key === previous ? (index + available.length - 1) % available.length
          : event.key === next ? (index + 1) % available.length : -1;
      if (target < 0) return;
      event.preventDefault();
      select(available[target].dataset.toolTab, { focus: true });
    };
    tab.addEventListener("click", click);
    tab.addEventListener("keydown", keydown);
    return { tab, click, keydown };
  });
  select(initialTab || tabs[0]?.dataset.toolTab, { notify: false });
  return {
    select,
    current: () => current,
    dispose() {
      for (const { tab, click, keydown } of listeners) {
        tab.removeEventListener("click", click);
        tab.removeEventListener("keydown", keydown);
      }
    },
  };
}
