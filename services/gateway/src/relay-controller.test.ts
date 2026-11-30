import assert from "node:assert/strict";
import test from "node:test";
import type { GatewayRelayConfig } from "./config.js";
import {
  GatewayRelayController,
  GatewayRelayControlError,
  type GatewayRelayClientControl,
  type GatewayRelayEnrollmentControl,
  type GatewayRelayIdentityPersistence,
  type GatewayRelayPreferencePersistence,
} from "./relay-controller.js";
import type {
  GatewayRelayEnrollmentResult,
  GatewayRelayIdentity,
} from "./relay-identity-store.js";

const draftIdentity: GatewayRelayIdentity = {
  version: 1,
  installationId: `ri-${"a".repeat(32)}`,
  installationSecret: "s".repeat(43),
  gatewayToken: "relay-token-must-stay-hidden",
};

const enrolledIdentity: GatewayRelayIdentity = {
  ...draftIdentity,
  gatewayId: "gw-1234567890abcdef",
  gatewayUrl: "wss://relay.example.com/relay/gateway",
  publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
};

const legacyConfig: GatewayRelayConfig = {
  url: enrolledIdentity.gatewayUrl!,
  gatewayId: enrolledIdentity.gatewayId!,
  gatewayToken: enrolledIdentity.gatewayToken,
  publicBaseUrl: enrolledIdentity.publicBaseUrl!,
};

class MemoryPreferenceStore implements GatewayRelayPreferencePersistence {
  constructor(public enabled = false) {}
  saves: boolean[] = [];

  async load() {
    return { version: 1 as const, enabled: this.enabled };
  }

  async save(enabled: boolean) {
    this.enabled = enabled;
    this.saves.push(enabled);
  }
}

class MemoryIdentityStore implements GatewayRelayIdentityPersistence {
  loads = 0;
  saves = 0;
  legacyConfig: GatewayRelayConfig | undefined;

  constructor(public identity: GatewayRelayIdentity) {}

  async loadOrCreate(legacy?: GatewayRelayConfig) {
    this.loads += 1;
    this.legacyConfig = legacy;
    return this.identity;
  }

  async saveEnrollment(
    identity: GatewayRelayIdentity,
    result: GatewayRelayEnrollmentResult,
  ) {
    this.saves += 1;
    this.identity = { ...identity, ...result };
    return this.identity;
  }
}

class FakeRelayClient implements GatewayRelayClientControl {
  starts = 0;
  stops = 0;
  connectionState = "stopped" as const | "connected";

  start() {
    this.starts += 1;
    this.connectionState = "connected";
  }

  async stop() {
    this.stops += 1;
    this.connectionState = "stopped";
  }

  getConnectionState() {
    return this.connectionState;
  }
}

class DeferredEnrollmentClient implements GatewayRelayEnrollmentControl {
  calls = 0;
  signal: AbortSignal | undefined;
  resolve: ((value: GatewayRelayEnrollmentResult) => void) | undefined;

  enroll(input: { signal?: AbortSignal }): Promise<GatewayRelayEnrollmentResult> {
    this.calls += 1;
    this.signal = input.signal;
    return new Promise((resolve, reject) => {
      this.resolve = resolve;
      input.signal?.addEventListener("abort", () => {
        reject(new Error("gateway_relay_enrollment_aborted"));
      }, { once: true });
    });
  }
}

test("Relay 默认关闭且不会提前创建身份或连接", async () => {
  const preferenceStore = new MemoryPreferenceStore(false);
  const identityStore = new MemoryIdentityStore(draftIdentity);
  const enrollmentClient = new DeferredEnrollmentClient();
  const clients: FakeRelayClient[] = [];
  const controller = createController({
    preferenceStore,
    identityStore,
    enrollmentClient,
    clients,
  });

  await controller.loadPreference();
  await controller.activateAfterGatewayListen();

  assert.equal(identityStore.loads, 0);
  assert.equal(enrollmentClient.calls, 0);
  assert.deepEqual(clients, []);
  assert.deepEqual(controller.getStatus(), {
    configured: true,
    enabled: false,
    connectionState: "disabled",
  });
});

test("Relay 用户开启后自动注册并连接，关闭后保留身份", async () => {
  const preferenceStore = new MemoryPreferenceStore(false);
  const identityStore = new MemoryIdentityStore(draftIdentity);
  const enrollmentClient = new DeferredEnrollmentClient();
  const clients: FakeRelayClient[] = [];
  const controller = createController({
    preferenceStore,
    identityStore,
    enrollmentClient,
    clients,
  });
  await controller.loadPreference();
  await controller.activateAfterGatewayListen();

  const enabling = controller.setEnabled(true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.getStatus().connectionState, "enrolling");
  enrollmentClient.resolve?.({
    gatewayId: enrolledIdentity.gatewayId!,
    gatewayUrl: enrolledIdentity.gatewayUrl!,
    publicBaseUrl: enrolledIdentity.publicBaseUrl!,
  });
  await enabling;

  assert.equal(identityStore.saves, 1);
  assert.equal(clients.length, 1);
  assert.equal(clients[0]?.starts, 1);
  assert.deepEqual(controller.getStatus(), {
    configured: true,
    enabled: true,
    connectionState: "connected",
    gatewayId: enrolledIdentity.gatewayId,
    publicBaseUrl: enrolledIdentity.publicBaseUrl,
  });

  await controller.setEnabled(false);
  assert.equal(clients[0]?.stops, 1);
  assert.deepEqual(preferenceStore.saves, [true, false]);
  assert.equal(identityStore.identity.gatewayId, enrolledIdentity.gatewayId);
  assert.equal(controller.getStatus().connectionState, "disabled");
  assert.doesNotMatch(JSON.stringify(controller.getStatus()), /relay-token-must-stay-hidden/);
});

test("Relay 已有身份或旧配置时直接连接而不重复注册", async () => {
  for (const legacy of [undefined, legacyConfig]) {
    const identityStore = new MemoryIdentityStore(enrolledIdentity);
    const enrollmentClient = new DeferredEnrollmentClient();
    const clients: FakeRelayClient[] = [];
    const controller = createController({
      preferenceStore: new MemoryPreferenceStore(true),
      identityStore,
      enrollmentClient,
      clients,
      legacyConfig: legacy,
    });

    await controller.loadPreference();
    await controller.activateAfterGatewayListen();
    assert.equal(enrollmentClient.calls, 0);
    assert.equal(clients[0]?.starts, 1);
    assert.equal(identityStore.legacyConfig, legacy);
  }
});

test("Relay 注册过程中关闭会取消申请且旧响应不能重新连接", async () => {
  const preferenceStore = new MemoryPreferenceStore(false);
  const identityStore = new MemoryIdentityStore(draftIdentity);
  const enrollmentClient = new DeferredEnrollmentClient();
  const clients: FakeRelayClient[] = [];
  const controller = createController({
    preferenceStore,
    identityStore,
    enrollmentClient,
    clients,
  });
  await controller.loadPreference();
  await controller.activateAfterGatewayListen();

  const enabling = controller.setEnabled(true);
  await new Promise((resolve) => setImmediate(resolve));
  await controller.setEnabled(false);
  await enabling;

  assert.equal(enrollmentClient.signal?.aborted, true);
  assert.equal(identityStore.saves, 0);
  assert.equal(clients.length, 0);
  assert.deepEqual(preferenceStore.saves, [true, false]);
  assert.equal(controller.getStatus().connectionState, "disabled");
});

test("Relay 注册受限时保留开启偏好并返回脱敏错误状态", async () => {
  const identityStore = new MemoryIdentityStore(draftIdentity);
  const controller = createController({
    preferenceStore: new MemoryPreferenceStore(false),
    identityStore,
    enrollmentClient: {
      enroll: async () => {
        const error = new Error("relay_enrollment_rate_limited") as Error & {
          code: string;
          retryAfterSeconds: number;
        };
        error.code = "relay_enrollment_rate_limited";
        error.retryAfterSeconds = 3600;
        throw error;
      },
    },
    clients: [],
  });
  await controller.loadPreference();
  await controller.activateAfterGatewayListen();
  const status = await controller.setEnabled(true);

  assert.equal(status.enabled, true);
  assert.equal(status.connectionState, "enrollment_failed");
  assert.equal(status.lastErrorCode, "relay_enrollment_rate_limited");
  assert.doesNotMatch(JSON.stringify(status), /relay-token-must-stay-hidden/);
});

test("Relay 服务地址缺失时拒绝用户开启", async () => {
  const controller = createController({
    preferenceStore: new MemoryPreferenceStore(false),
    identityStore: new MemoryIdentityStore(draftIdentity),
    enrollmentClient: new DeferredEnrollmentClient(),
    clients: [],
    relayServiceUrl: undefined,
  });
  await controller.loadPreference();
  await controller.activateAfterGatewayListen();

  await assert.rejects(
    () => controller.setEnabled(true),
    (error: unknown) => error instanceof GatewayRelayControlError
      && error.code === "gateway_relay_not_configured",
  );
  assert.deepEqual(controller.getStatus(), {
    configured: false,
    enabled: false,
    connectionState: "unavailable",
  });
});

function createController(input: {
  preferenceStore: MemoryPreferenceStore;
  identityStore: MemoryIdentityStore;
  enrollmentClient: GatewayRelayEnrollmentControl;
  clients: FakeRelayClient[];
  legacyConfig?: GatewayRelayConfig;
  relayServiceUrl?: string;
}) {
  return new GatewayRelayController({
    relayServiceUrl: input.relayServiceUrl === undefined
      && !("relayServiceUrl" in input)
      ? "wss://relay.example.com/relay/gateway"
      : input.relayServiceUrl,
    legacyConfig: input.legacyConfig,
    gatewayVersion: "1.4.43",
    preferenceStore: input.preferenceStore,
    identityStore: input.identityStore,
    enrollmentClient: input.enrollmentClient,
    clientFactory: () => {
      const client = new FakeRelayClient();
      input.clients.push(client);
      return client;
    },
  });
}
