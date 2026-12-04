const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  TOGGLE_TITLEBAR_MENU: "desktop:toggle-titlebar-menu",
});

contextBridge.exposeInMainWorld("rcodingTitlebar", Object.freeze({
  platform: process.platform,
  toggleMenu: () => ipc.send(IPC_CHANNELS.TOGGLE_TITLEBAR_MENU),
}));
