const elements = {
  gatewayList: document.querySelector("#gatewayList"),
  emptyState: document.querySelector("#emptyState"),
  zoomValue: document.querySelector("#zoomValue"),
};

let busy = false;

function createGatewayItem(gateway, activeGatewayId) {
  const button = document.createElement("button");
  const active = gateway.id === activeGatewayId;
  button.type = "button";
  button.className = "gateway-item";
  button.dataset.action = "activate";
  button.dataset.gatewayId = gateway.id;
  button.setAttribute("role", "option");
  button.setAttribute("aria-selected", active ? "true" : "false");

  const check = document.createElement("span");
  check.className = "gateway-check";
  check.textContent = active ? "✓" : "";
  check.setAttribute("aria-hidden", "true");
  const name = document.createElement("span");
  name.className = "gateway-name";
  name.textContent = gateway.name;
  const origin = document.createElement("span");
  origin.className = "gateway-origin";
  origin.textContent = gateway.origin;
  button.append(check, name, origin);
  return button;
}

function render(state) {
  const gateways = Array.isArray(state?.gateways) ? state.gateways : [];
  elements.gatewayList.replaceChildren(...gateways.map((gateway) => (
    createGatewayItem(gateway, state.activeGatewayId)
  )));
  elements.emptyState.hidden = gateways.length > 0;
  elements.zoomValue.textContent = `${Number(state?.zoomPercent) || 100}%`;
}

async function runAction(action, gatewayId) {
  if (busy) return;
  busy = true;
  try {
    await window.rcodingMenu.runAction(action, gatewayId);
  } finally {
    busy = false;
  }
}

document.addEventListener("click", (event) => {
  const control = event.target.closest("[data-action]");
  if (!control) return;
  void runAction(control.dataset.action, control.dataset.gatewayId);
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") window.rcodingMenu.dismiss();
});

window.rcodingMenu.getState().then((state) => {
  render(state);
  document.querySelector("[data-action]")?.focus();
}).catch(() => {
  window.rcodingMenu.dismiss();
});
