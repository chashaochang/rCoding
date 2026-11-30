import assert from "node:assert/strict";
import test from "node:test";

import { GatewayManagerController } from "../src/gateway-manager-controller.js";

function createHarness(initialConfig, options = {}) {
  let config = structuredClone(initialConfig);
  const saves = [];
  const activations = [];
  const removals = [];
  const controller = new GatewayManagerController({
    appVersion: "0.2.0",
    configStore: {
      load: async () => structuredClone(config),
      save: async (value) => {
        config = structuredClone(value);
        saves.push(structuredClone(value));
        return structuredClone(value);
      },
    },
    normalizeOrigin: (value) => String(value).trim().replace(/\/$/, ""),
    probe: options.probe || (async (origin) => ({ origin, gatewayName: "Detected Gateway" })),
    now: options.now || (() => 100),
    onActivated: async (profile, previous, probeResult) => (
      activations.push({ profile, previous, probeResult })
    ),
    onRemoved: async (profile, next) => removals.push({ profile, next }),
  });
  return { activations, controller, getConfig: () => config, removals, saves };
}

const baseConfig = {
  version: 2,
  gateways: [
    { id: "office", name: "Office", origin: "https://office.example.com", lastUsedAt: 20 },
    { id: "home", name: "Home", origin: "https://home.example.com", lastUsedAt: 10 },
  ],
  activeGatewayId: "office",
  window: { bounds: { x: 0, y: 0, width: 1440, height: 900 }, maximized: false },
};

test("管理器返回非敏感 Gateway 列表和活动 ID", async () => {
  const { controller } = createHarness(baseConfig);

  assert.deepEqual(await controller.getState(), {
    appVersion: "0.2.0",
    gateways: baseConfig.gateways,
    activeGatewayId: "office",
  });
});

test("新增 Gateway 先探测再保存并激活", async () => {
  const calls = [];
  const harness = createHarness(baseConfig, {
    probe: async (origin) => {
      calls.push(origin);
      return { origin, gatewayName: "Lab Gateway" };
    },
  });

  const result = await harness.controller.saveGateway({
    name: "",
    origin: "https://lab.example.com/",
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["https://lab.example.com"]);
  assert.equal(result.gateway.name, "Lab Gateway");
  assert.equal(harness.getConfig().activeGatewayId, result.gateway.id);
  assert.equal(harness.activations.length, 1);
  assert.equal(harness.activations[0].profile.id, result.gateway.id);
});

test("重新激活当前 Gateway 时仍探测并触发 Console 挂载", async () => {
  const probes = [];
  const harness = createHarness(baseConfig, {
    probe: async (origin) => {
      probes.push(origin);
      return { origin, gatewayName: "Office" };
    },
    now: () => 300,
  });

  const result = await harness.controller.activateGateway("office");

  assert.equal(result.ok, true);
  assert.deepEqual(probes, ["https://office.example.com"]);
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.equal(harness.getConfig().gateways[0].lastUsedAt, 300);
  assert.equal(harness.saves.length, 1);
  assert.deepEqual(harness.activations, [{
    profile: { ...baseConfig.gateways[0], lastUsedAt: 300 },
    previous: baseConfig.gateways[0],
    probeResult: {
      origin: "https://office.example.com",
      gatewayName: "Office",
    },
  }]);
});

test("激活回调复用探测得到的 Gateway 版本", async () => {
  const harness = createHarness(baseConfig, {
    probe: async (origin) => ({
      origin,
      gatewayName: "Home",
      gatewayVersion: "1.5.1",
    }),
  });

  const result = await harness.controller.activateGateway("home");

  assert.equal(result.ok, true);
  assert.equal(harness.activations[0].probeResult.gatewayVersion, "1.5.1");
});

test("切换失败保持原活动 Gateway", async () => {
  const harness = createHarness(baseConfig, {
    probe: async () => {
      throw Object.assign(new Error("连接 Gateway 超时，请检查地址和网络。"), {
        code: "timeout",
      });
    },
  });

  const result = await harness.controller.activateGateway("home");

  assert.deepEqual(result, {
    ok: false,
    error: { code: "timeout", message: "连接 Gateway 超时，请检查地址和网络。" },
  });
  assert.equal(harness.getConfig().activeGatewayId, "office");
  assert.equal(harness.saves.length, 0);
  assert.equal(harness.activations.length, 0);
});

test("重复切换复用同一个在途任务", async () => {
  let resolveProbe;
  let probeCount = 0;
  const harness = createHarness(baseConfig, {
    probe: async (origin) => {
      probeCount += 1;
      return new Promise((resolve) => {
        resolveProbe = () => resolve({ origin, gatewayName: "Home" });
      });
    },
  });

  const first = harness.controller.activateGateway("home");
  const second = harness.controller.activateGateway("home");
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  resolveProbe();
  await first;
  assert.equal(probeCount, 1);
});

test("删除 Gateway 返回下一个活动项", async () => {
  const harness = createHarness(baseConfig);

  const result = await harness.controller.removeGateway("office");

  assert.equal(result.ok, true);
  assert.equal(result.removed.id, "office");
  assert.equal(result.activeGateway.id, "home");
  assert.equal(harness.getConfig().activeGatewayId, "home");
  assert.deepEqual(harness.removals, [{
    profile: baseConfig.gateways[0],
    next: baseConfig.gateways[1],
  }]);
});

test("Console 导航失败时回滚活动 Gateway 配置", async () => {
  let config = structuredClone(baseConfig);
  const controller = new GatewayManagerController({
    configStore: {
      load: async () => structuredClone(config),
      save: async (value) => {
        config = structuredClone(value);
        return structuredClone(value);
      },
    },
    probe: async (origin) => ({ origin, gatewayName: "Home" }),
    onActivated: async () => {
      throw Object.assign(new Error("无法加载 Gateway Console，请检查地址和网络。"), {
        code: "console_load_failed",
      });
    },
  });

  const result = await controller.activateGateway("home");

  assert.deepEqual(result, {
    ok: false,
    error: {
      code: "console_load_failed",
      message: "无法加载 Gateway Console，请检查地址和网络。",
    },
  });
  assert.equal(config.activeGatewayId, "office");
});
