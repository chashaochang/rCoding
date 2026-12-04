const elements = {
  form: document.querySelector("#gatewayForm"),
  list: document.querySelector("#gatewayList"),
  name: document.querySelector("#gatewayName"),
  origin: document.querySelector("#gatewayOrigin"),
  newButton: document.querySelector("#newGatewayButton"),
  closeButton: document.querySelector("#spaceModalCloseButton"),
  saveButton: document.querySelector("#saveGatewayButton"),
  switchButton: document.querySelector("#switchGatewayButton"),
  removeButton: document.querySelector("#removeGatewayButton"),
  error: document.querySelector("#managerError"),
  empty: document.querySelector("#emptyState"),
  title: document.querySelector("#editorTitle"),
  activeBadge: document.querySelector("#activeBadge"),
  count: document.querySelector("#gatewayCount"),
  version: document.querySelector("#appVersion"),
};

let state = { gateways: [], activeGatewayId: null, dismissible: false };
let selectedGatewayId = null;
let busy = false;

function selectedGateway() {
  return state.gateways.find((item) => item.id === selectedGatewayId) || null;
}

function isReconnectingCurrentGateway(gateway = selectedGateway()) {
  return Boolean(gateway && gateway.id === state.activeGatewayId && !state.dismissible);
}

function canActivateGateway(gateway = selectedGateway()) {
  return Boolean(gateway && (
    gateway.id !== state.activeGatewayId || isReconnectingCurrentGateway(gateway)
  ));
}

function setLoading(loading) {
  busy = loading;
  elements.saveButton.dataset.loading = loading ? "true" : "false";
  elements.newButton.disabled = loading;
  elements.closeButton.disabled = loading;
  elements.saveButton.disabled = loading;
  elements.switchButton.disabled = loading || !canActivateGateway();
  elements.removeButton.disabled = loading || !selectedGatewayId;
  elements.name.disabled = loading;
  elements.origin.disabled = loading;
}

function showError(message) {
  elements.error.textContent = String(message || "");
  elements.origin.setAttribute("aria-invalid", message ? "true" : "false");
}

function updateState(nextState) {
  state = {
    gateways: Array.isArray(nextState?.gateways) ? nextState.gateways : [],
    activeGatewayId: nextState?.activeGatewayId || null,
    dismissible: Boolean(nextState?.dismissible),
  };
  elements.closeButton.hidden = !state.dismissible;
}

function createGatewayItem(gateway) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "gateway-item";
  if (gateway.id === state.activeGatewayId) {
    button.classList.add("gateway-item-current");
  }
  button.dataset.gatewayId = gateway.id;
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", gateway.id === selectedGatewayId ? "true" : "false");

  const name = document.createElement("span");
  name.className = "gateway-item-name";
  name.textContent = gateway.name;
  const origin = document.createElement("span");
  origin.className = "gateway-item-origin";
  origin.textContent = gateway.origin;
  button.append(name, origin);
  return button;
}

function renderList() {
  elements.list.replaceChildren(...state.gateways.map(createGatewayItem));
  elements.empty.hidden = state.gateways.length > 0;
  elements.count.textContent = `已保存 ${state.gateways.length}/20 个空间`;
}

function renderEditor() {
  const gateway = selectedGateway();
  elements.title.textContent = gateway ? gateway.name : "新增空间";
  elements.name.value = gateway?.name || "";
  elements.origin.value = gateway?.origin || "";
  elements.activeBadge.hidden = !gateway || gateway.id !== state.activeGatewayId;
  elements.switchButton.textContent = isReconnectingCurrentGateway(gateway) ? "重新连接" : "切换";
  elements.switchButton.disabled = busy || !canActivateGateway(gateway);
  elements.removeButton.disabled = busy || !gateway;
}

function render() {
  renderList();
  renderEditor();
}

function selectGateway(id) {
  selectedGatewayId = state.gateways.some((item) => item.id === id) ? id : null;
  showError("");
  render();
}

async function runAction(action) {
  if (busy) return null;
  showError("");
  setLoading(true);
  try {
    const result = await action();
    if (!result?.ok) {
      showError(result?.error?.message || "Gateway 操作失败，请重试。");
      return null;
    }
    updateState(result);
    return result;
  } catch {
    showError("Gateway 操作失败，请重试。");
    return null;
  } finally {
    setLoading(false);
  }
}

async function requestClose() {
  if (busy || !state.dismissible) return;
  const result = await window.rcodingDesktop.closeSpaceModal();
  if (result?.ok === false) {
    showError(result?.error?.message || "暂时无法关闭空间管理。");
  }
}

async function initialize() {
  try {
    const initialState = await window.rcodingDesktop.getGatewayState();
    updateState(initialState);
    selectedGatewayId = state.activeGatewayId || state.gateways[0]?.id || null;
    elements.version.textContent = initialState.appVersion ? `v${initialState.appVersion}` : "";
    showError(initialState.errorMessage);
    render();
    (selectedGatewayId ? elements.name : elements.origin).focus();
  } catch {
    showError("无法读取客户端配置，请重新启动应用。");
  }
}

elements.list.addEventListener("click", (event) => {
  const item = event.target.closest("[data-gateway-id]");
  if (!item || busy) return;
  selectGateway(item.dataset.gatewayId);
});

elements.newButton.addEventListener("click", () => {
  if (busy) return;
  selectGateway(null);
  elements.name.focus();
});

elements.closeButton.addEventListener("click", () => {
  void requestClose();
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.dismissible && !busy) {
    event.preventDefault();
    void requestClose();
  }
});

window.rcodingDesktop.onBeginNewGateway(() => {
  if (busy) return;
  selectGateway(null);
  elements.name.focus();
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const result = await runAction(() => window.rcodingDesktop.saveGateway({
    id: selectedGatewayId,
    name: elements.name.value,
    origin: elements.origin.value,
  }));
  if (!result) return;
  selectedGatewayId = result.gateway?.id || selectedGatewayId;
  render();
});

elements.switchButton.addEventListener("click", async () => {
  if (!selectedGatewayId) return;
  const result = await runAction(() => (
    window.rcodingDesktop.activateGateway(selectedGatewayId)
  ));
  if (result) render();
});

elements.removeButton.addEventListener("click", async () => {
  const gateway = selectedGateway();
  if (!gateway || !window.confirm(`删除“${gateway.name}”？`)) return;
  const result = await runAction(() => window.rcodingDesktop.removeGateway(gateway.id));
  if (!result) return;
  selectedGatewayId = result.activeGateway?.id || state.gateways[0]?.id || null;
  render();
});

initialize();
