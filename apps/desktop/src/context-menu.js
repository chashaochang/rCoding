const EDIT_ACTIONS = [
  ["canCut", "剪切", "cut"],
  ["canCopy", "复制", "copy"],
  ["canPaste", "粘贴", "paste"],
  ["canSelectAll", "全选", "selectAll"],
];

function canShowAction(flag, params, hasSelection) {
  const editFlags = params.editFlags || {};
  if (flag === "canCopy") {
    return hasSelection && editFlags.canCopy !== false;
  }
  return Boolean(params.isEditable && editFlags[flag]);
}

export function buildContextMenuTemplate(params = {}, webContents) {
  const hasSelection = Boolean(String(params.selectionText || "").trim());
  return EDIT_ACTIONS.flatMap(([flag, label, command]) => {
    if (!canShowAction(flag, params, hasSelection)) return [];
    return [{
      label,
      click: () => {
        if (webContents?.isDestroyed?.()) return;
        try {
          webContents?.[command]?.();
        } catch {
          // 页面可能在菜单打开后立即销毁，编辑命令失败时无需中断主进程。
        }
      },
    }];
  });
}

export function installContextMenu(webContents, options = {}) {
  const listener = (_event, params) => {
    if (webContents?.isDestroyed?.()) return;
    const template = buildContextMenuTemplate(params, webContents);
    if (template.length === 0) return;
    options.popup?.(template);
  };
  webContents.on("context-menu", listener);

  return () => {
    webContents.removeListener?.("context-menu", listener);
  };
}
