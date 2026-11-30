const ICONS = {
  connection: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2"/>',
  models: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  advanced: '<path d="M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6"/>',
};

/** 页签只切换同一份表单的可见性，切换不重建字段，也不触发请求。 */
export function createProviderConfigTabs({ el, t, id, initialTab = "connection", showModels = true, stacked = false, onChange }) {
  const element = el("div", "provider-config-layout");
  const navigation = el("div", "provider-config-tabs");
  navigation.setAttribute("role", "tablist");
  navigation.setAttribute("aria-label", t("Provider 配置"));
  if (stacked) navigation.hidden = true;
  const content = el("div", "provider-config-panels");
  const panels = {};
  const entries = [
    ["connection", "连接"], ["models", "模型"], ["advanced", "高级设置"],
  ].filter(([name]) => showModels || name !== "models").map(([name, label]) => {
    const button = el("button", "provider-config-tab");
    button.type = "button";
    button.id = `provider-${id}-tab-${name}`;
    button.dataset.providerTab = name;
    button.setAttribute("role", "tab");
    const icon = el("span", "provider-config-tab-icon");
    icon.setAttribute("aria-hidden", "true");
    // SVG来自固定图标集，不插入Provider或用户输入。
    icon.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
    button.append(icon, el("span", "", t(label)));
    const panel = el("section", "provider-config-panel");
    panel.id = `provider-${id}-panel-${name}`;
    panel.dataset.providerPanel = name;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    button.setAttribute("aria-controls", panel.id);
    panels[name] = panel;
    navigation.append(button);
    content.append(panel);
    return { name, button, panel };
  });
  element.append(navigation, content);
  navigation.setAttribute("aria-orientation", "horizontal");

  function select(name, { focus = false } = {}) {
    const selected = entries.find((entry) => entry.name === name) || entries[0];
    for (const entry of entries) {
      const active = entry === selected;
      entry.button.setAttribute("aria-selected", String(active));
      entry.button.tabIndex = active ? 0 : -1;
      entry.panel.hidden = stacked ? false : !active;
    }
    onChange?.(selected.name);
    if (focus && !stacked) selected.button.focus({ preventScroll: true });
  }
  entries.forEach((entry, index) => {
    entry.button.addEventListener("click", () => { if (!entry.button.disabled) select(entry.name); });
    entry.button.addEventListener("keydown", (event) => {
      if (entry.button.disabled) return;
      const horizontal = true;
      const previous = horizontal ? "ArrowLeft" : "ArrowUp";
      const next = horizontal ? "ArrowRight" : "ArrowDown";
      const target = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1
        : event.key === previous ? (index + entries.length - 1) % entries.length
          : event.key === next ? (index + 1) % entries.length : -1;
      if (target < 0 || entries[target].button.disabled) return;
      event.preventDefault();
      select(entries[target].name, { focus: true });
    });
  });
  select(initialTab);
  return {
    element, panels,
    revealField(field) {
      const entry = field && entries.find(({ panel }) => panel.contains(field));
      if (entry) select(entry.name);
    },
    dispose() {},
  };
}
