const { contextBridge, ipcRenderer: ipc } = require("electron");

const IPC_CHANNELS = Object.freeze({
  ACTIVATE_GATEWAY: "desktop:activate-gateway",
  CLOSE_SPACE_MODAL: "desktop:close-space-modal",
  GET_GATEWAY_STATE: "desktop:get-gateway-state",
  REMOVE_GATEWAY: "desktop:remove-gateway",
  SAVE_GATEWAY: "desktop:save-gateway",
});

const IPC_EVENTS = Object.freeze({
  BEGIN_NEW_GATEWAY: "desktop:begin-new-gateway",
});

contextBridge.exposeInMainWorld("rcodingDesktop", Object.freeze({
  getGatewayState: () => ipc.invoke(IPC_CHANNELS.GET_GATEWAY_STATE),
  saveGateway: (value) => ipc.invoke(IPC_CHANNELS.SAVE_GATEWAY, value),
  activateGateway: (id) => ipc.invoke(IPC_CHANNELS.ACTIVATE_GATEWAY, id),
  closeSpaceModal: () => ipc.invoke(IPC_CHANNELS.CLOSE_SPACE_MODAL),
  removeGateway: (id) => ipc.invoke(IPC_CHANNELS.REMOVE_GATEWAY, id),
  onBeginNewGateway: (callback) => {
    const listener = () => callback();
    ipc.on(IPC_EVENTS.BEGIN_NEW_GATEWAY, listener);
    return () => ipc.removeListener(IPC_EVENTS.BEGIN_NEW_GATEWAY, listener);
  },
}));
