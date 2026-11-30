import assert from "node:assert/strict";
import test from "node:test";

import {
  GatewayProfileError,
  MAX_GATEWAYS,
  activateGateway,
  addGateway,
  normalizeGatewayState,
  recentGateways,
  removeGateway,
  setGatewayConsoleVersion,
  updateGateway,
} from "../src/gateway-profiles.js";

const windowState = {
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  maximized: false,
};

function baseState() {
  return normalizeGatewayState({
    version: 2,
    gateways: [
      {
        id: "office",
        name: "Office",
        origin: "https://office.example.com",
        lastUsedAt: 20,
        consoleVersion: "1.5.0",
      },
      { id: "home", name: "Home", origin: "https://home.example.com", lastUsedAt: 10 },
    ],
    activeGatewayId: "office",
    window: windowState,
  });
}

test("旧 gatewayOrigin 配置迁移为单个活动 Gateway", () => {
  const state = normalizeGatewayState({
    gatewayOrigin: "https://gateway.example.com",
    window: windowState,
  });

  assert.equal(state.version, 2);
  assert.equal(state.gateways.length, 1);
  assert.equal(state.gateways[0].origin, "https://gateway.example.com");
  assert.equal(state.gateways[0].name, "gateway.example.com");
  assert.equal(state.activeGatewayId, state.gateways[0].id);
});

test("Gateway 名称和 origin 必须唯一", () => {
  const state = baseState();

  assert.throws(
    () => addGateway(state, {
      id: "duplicate-name",
      name: " office ",
      origin: "https://other.example.com",
      lastUsedAt: 30,
    }),
    (error) => error instanceof GatewayProfileError && error.code === "duplicate_name",
  );
  assert.throws(
    () => addGateway(state, {
      id: "duplicate-origin",
      name: "Other",
      origin: "https://office.example.com",
      lastUsedAt: 30,
    }),
    (error) => error instanceof GatewayProfileError && error.code === "duplicate_origin",
  );
});

test("最多保存 20 个 Gateway", () => {
  let state = normalizeGatewayState({ version: 2, gateways: [], window: windowState });
  for (let index = 0; index < MAX_GATEWAYS; index += 1) {
    state = addGateway(state, {
      id: `gateway-${index}`,
      name: `Gateway ${index}`,
      origin: `https://gateway-${index}.example.com`,
      lastUsedAt: index,
    });
  }

  assert.throws(
    () => addGateway(state, {
      id: "overflow",
      name: "Overflow",
      origin: "https://overflow.example.com",
      lastUsedAt: 99,
    }),
    (error) => error instanceof GatewayProfileError && error.code === "limit_reached",
  );
});

test("激活、更新和删除保持稳定活动项", () => {
  let state = baseState();
  state = activateGateway(state, "home", 40);
  assert.equal(state.activeGatewayId, "home");
  assert.equal(state.gateways.find((item) => item.id === "home").lastUsedAt, 40);

  state = updateGateway(state, "home", {
    name: "Home Lab",
    origin: "https://lab.example.com",
  });
  assert.equal(state.gateways.find((item) => item.id === "home").name, "Home Lab");

  state = removeGateway(state, "home");
  assert.equal(state.activeGatewayId, "office");
  assert.deepEqual(state.gateways.map((item) => item.id), ["office"]);
});

test("Console 版本随 profile 持久化，地址变化时主动失效", () => {
  let state = baseState();
  assert.equal(state.gateways.find((item) => item.id === "office").consoleVersion, "1.5.0");

  state = updateGateway(state, "office", {
    name: "Office Renamed",
    origin: "https://office.example.com",
  });
  assert.equal(state.gateways.find((item) => item.id === "office").consoleVersion, "1.5.0");

  state = setGatewayConsoleVersion(state, "office", "1.5.1");
  assert.equal(state.gateways.find((item) => item.id === "office").consoleVersion, "1.5.1");

  state = updateGateway(state, "office", {
    name: "Office Renamed",
    origin: "https://office-new.example.com",
  });
  assert.equal("consoleVersion" in state.gateways.find((item) => item.id === "office"), false);
});

test("损坏的 Console 版本不会进入 profile", () => {
  const state = normalizeGatewayState({
    version: 2,
    gateways: [{
      id: "office",
      name: "Office",
      origin: "https://office.example.com",
      consoleVersion: "../invalid",
    }],
    activeGatewayId: "office",
  });

  assert.equal("consoleVersion" in state.gateways[0], false);
});

test("最近使用 Gateway 按时间降序返回且不修改原数组", () => {
  const state = baseState();
  const recent = recentGateways(state, 1);

  assert.deepEqual(recent.map((item) => item.id), ["office"]);
  assert.deepEqual(state.gateways.map((item) => item.id), ["office", "home"]);
});

test("损坏的已存条目不会在读取时生成随机 ID", () => {
  const state = normalizeGatewayState({
    version: 2,
    gateways: [
      { name: "Missing ID", origin: "https://missing.example.com" },
      { id: "valid", name: "Valid", origin: "https://valid.example.com" },
    ],
    activeGatewayId: "valid",
  });

  assert.deepEqual(state.gateways.map((item) => item.id), ["valid"]);
});
