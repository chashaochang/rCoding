import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { GatewayRelayConfig } from "./config.js";
import { GatewayRelayIdentityStore } from "./relay-identity-store.js";

test("Relay 身份首次创建后原子保存并在重启时复用", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-relay-id-"));
  const filePath = path.join(directory, "relay-identity.json");
  try {
    const store = new GatewayRelayIdentityStore(filePath);
    const first = await store.loadOrCreate();
    const repeated = await new GatewayRelayIdentityStore(filePath).loadOrCreate();

    assert.deepEqual(repeated, first);
    assert.match(first.installationId, /^ri-[a-f0-9]{32}$/);
    assert.match(first.installationSecret, /^[A-Za-z0-9_-]{43}$/);
    assert.match(first.gatewayToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(first.gatewayId, undefined);
    assert.equal((await fs.stat(filePath)).mode & 0o777, 0o600);
    assert.deepEqual(await fs.readdir(directory), ["relay-identity.json"]);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Relay 身份可迁移旧配置并保存自动注册结果", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-relay-id-"));
  const filePath = path.join(directory, "relay-identity.json");
  const legacy: GatewayRelayConfig = {
    url: "wss://relay.example.com/relay/gateway",
    gatewayId: "gw-1234567890abcdef",
    gatewayToken: "legacy-gateway-token-value",
    publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
  };
  try {
    const store = new GatewayRelayIdentityStore(filePath);
    const migrated = await store.loadOrCreate(legacy);
    assert.equal(migrated.gatewayId, legacy.gatewayId);
    assert.equal(migrated.gatewayUrl, legacy.url);
    assert.equal(migrated.gatewayToken, legacy.gatewayToken);
    assert.equal(migrated.publicBaseUrl, legacy.publicBaseUrl);

    await fs.rm(filePath);
    const draft = await store.loadOrCreate();
    const enrolled = await store.saveEnrollment(draft, {
      gatewayId: "gw-fedcba0987654321",
      gatewayUrl: "wss://relay.example.com/relay/gateway",
      publicBaseUrl: "https://relay.rcodex.org/gw-fedcba0987654321",
    });
    assert.equal(enrolled.gatewayId, "gw-fedcba0987654321");
    assert.equal(enrolled.publicBaseUrl, "https://relay.rcodex.org/gw-fedcba0987654321");
    assert.equal(enrolled.gatewayToken, draft.gatewayToken);
    assert.deepEqual(await store.load(), enrolled);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test("Relay 身份损坏或注册响应不安全时拒绝使用", async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcodex-relay-id-"));
  const filePath = path.join(directory, "relay-identity.json");
  try {
    await fs.writeFile(filePath, '{"version":1,"gatewayToken":"secret"}', "utf8");
    const store = new GatewayRelayIdentityStore(filePath);
    await assert.rejects(() => store.load(), /gateway_relay_identity_invalid/);

    await fs.rm(filePath);
    const draft = await store.loadOrCreate();
    await assert.rejects(
      () => store.saveEnrollment(draft, {
        gatewayId: "gw-1234567890abcdef",
        gatewayUrl: "ws://relay.example.com/relay/gateway",
        publicBaseUrl: "https://relay.rcodex.org/gw-1234567890abcdef",
      }),
      /gateway_relay_identity_invalid/,
    );
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});
