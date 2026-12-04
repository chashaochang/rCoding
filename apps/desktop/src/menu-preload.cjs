const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  DISMISS_TITLEBAR_MENU: "desktop:dismiss-titlebar-menu",
  GET_TITLEBAR_MENU_STATE: "desktop:get-titlebar-menu-state",
  RUN_TITLEBAR_MENU_ACTION: "desktop:run-titlebar-menu-action",
});

contextBridge.exposeInMainWorld("rcodingMenu", Object.freeze({
  getState: () => ipc.invoke(IPC_CHANNELS.GET_TITLEBAR_MENU_STATE),
  runAction: (action, gatewayId) => (
    ipc.invoke(IPC_CHANNELS.RUN_TITLEBAR_MENU_ACTION, action, gatewayId)
  ),
  dismiss: () => ipc.send(IPC_CHANNELS.DISMISS_TITLEBAR_MENU),
}));
