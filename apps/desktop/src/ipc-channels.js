export const IPC_CHANNELS = Object.freeze({
  ACTIVATE_GATEWAY: "desktop:activate-gateway",
  CLOSE_SPACE_MODAL: "desktop:close-space-modal",
  CONSOLE_THEME_CHANGED: "desktop:console-theme-changed",
  DISMISS_TITLEBAR_MENU: "desktop:dismiss-titlebar-menu",
  GET_TITLEBAR_MENU_STATE: "desktop:get-titlebar-menu-state",
  GET_GATEWAY_STATE: "desktop:get-gateway-state",
  REMOVE_GATEWAY: "desktop:remove-gateway",
  RUN_TITLEBAR_MENU_ACTION: "desktop:run-titlebar-menu-action",
  SAVE_GATEWAY: "desktop:save-gateway",
  TOGGLE_TITLEBAR_MENU: "desktop:toggle-titlebar-menu",
});

export const IPC_EVENTS = Object.freeze({
  BEGIN_NEW_GATEWAY: "desktop:begin-new-gateway",
});
