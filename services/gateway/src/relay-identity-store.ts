import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizeGatewayRelayPublicBaseUrl,
  normalizeGatewayRelayUrl,
  type GatewayRelayConfig,
} from "./config.js";
import {
  generateE2eeIdentityKeyPair,
  validateE2eeIdentityKeyPair,
  type RelayE2eeIdentityKeyPair,
} from "./relay-e2ee.js";

export interface GatewayRelayIdentity {
  version: 1;
  installationId: string;
  installationSecret: string;
  gatewayToken: string;
  gatewayId?: string;
  gatewayUrl?: string;
  publicBaseUrl?: string;
  e2eePrivateKeyPkcs8Base64?: string;
  e2eePublicKeyRawBase64Url?: string;
}

export interface GatewayRelayEnrollmentResult {
  gatewayId: string;
  gatewayUrl: string;
  publicBaseUrl: string;
}

export class GatewayRelayIdentityStore {
  private pendingCreate: Promise<GatewayRelayIdentity> | undefined;

  constructor(private readonly filePath: string) {}

  async load(): Promise<GatewayRelayIdentity | undefined> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return undefined;
      }
      throw error;
    }
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new Error("gateway_relay_identity_invalid");
    }
    return normalizeIdentity(decoded);
  }

  async loadOrCreate(
    legacyConfig?: GatewayRelayConfig,
  ): Promise<GatewayRelayIdentity> {
    // Relay 开关与匿名统计共用同一身份；并发首次创建时合并为一次，避免生成两个不同 ID。
    if (!this.pendingCreate) {
      this.pendingCreate = this.loadOrCreateOnce(legacyConfig).finally(() => {
        this.pendingCreate = undefined;
      });
    }
    return this.pendingCreate;
  }

  private async loadOrCreateOnce(
    legacyConfig?: GatewayRelayConfig,
  ): Promise<GatewayRelayIdentity> {
    const existing = await this.load();
    if (existing) {
      // 老版本 relay-identity.json 尚未生成长期 E2EE 身份密钥时自动补齐并落盘，保持现有 gatewayId 不变。
      if (
        !existing.e2eePrivateKeyPkcs8Base64
        || !existing.e2eePublicKeyRawBase64Url
      ) {
        const keyPair = generateE2eeIdentityKeyPair();
        const upgraded: GatewayRelayIdentity = {
          ...existing,
          e2eePrivateKeyPkcs8Base64: keyPair.privateKeyPkcs8Base64,
          e2eePublicKeyRawBase64Url: keyPair.publicKeyRawBase64Url,
        };
        await this.write(upgraded);
        return upgraded;
      }
      return existing;
    }
    const keyPair = generateE2eeIdentityKeyPair();
    const identity: GatewayRelayIdentity = {
      version: 1,
      installationId: `ri-${randomBytes(16).toString("hex")}`,
      installationSecret: randomBytes(32).toString("base64url"),
      gatewayToken: legacyConfig?.gatewayToken
        ?? randomBytes(32).toString("base64url"),
      e2eePrivateKeyPkcs8Base64: keyPair.privateKeyPkcs8Base64,
      e2eePublicKeyRawBase64Url: keyPair.publicKeyRawBase64Url,
      ...(legacyConfig
        ? {
            gatewayId: legacyConfig.gatewayId,
            gatewayUrl: legacyConfig.url,
            publicBaseUrl: legacyConfig.publicBaseUrl,
          }
        : {}),
    };
    await this.write(identity);
    return identity;
  }

  async saveEnrollment(
    identity: GatewayRelayIdentity,
    result: GatewayRelayEnrollmentResult,
  ): Promise<GatewayRelayIdentity> {
    const normalizedDraft = normalizeIdentity(identity);
    const enrolled = normalizeIdentity({
      ...normalizedDraft,
      gatewayId: result.gatewayId,
      gatewayUrl: result.gatewayUrl,
      publicBaseUrl: result.publicBaseUrl,
    });
    await this.write(enrolled);
    return enrolled;
  }

  private async write(identity: GatewayRelayIdentity): Promise<void> {
    const normalized = normalizeIdentity(identity);
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}-${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        temporaryPath,
        `${JSON.stringify(normalized, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await fs.rename(temporaryPath, this.filePath);
      await fs.chmod(this.filePath, 0o600);
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }
}

export function isEnrolledRelayIdentity(
  identity: GatewayRelayIdentity,
): identity is GatewayRelayIdentity & Required<Pick<
  GatewayRelayIdentity,
  "gatewayId" | "gatewayUrl" | "publicBaseUrl"
>> {
  return Boolean(identity.gatewayId && identity.gatewayUrl && identity.publicBaseUrl);
}

export function getRelayIdentityE2eeKeyPair(
  identity: GatewayRelayIdentity | undefined,
): RelayE2eeIdentityKeyPair | undefined {
  if (
    !identity?.e2eePrivateKeyPkcs8Base64
    || !identity.e2eePublicKeyRawBase64Url
  ) {
    return undefined;
  }
  return {
    privateKeyPkcs8Base64: identity.e2eePrivateKeyPkcs8Base64,
    publicKeyRawBase64Url: identity.e2eePublicKeyRawBase64Url,
  };
}

function normalizeIdentity(value: unknown): GatewayRelayIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("gateway_relay_identity_invalid");
  }
  const record = value as Record<string, unknown>;
  const allowedFields = new Set([
    "version",
    "installationId",
    "installationSecret",
    "gatewayToken",
    "gatewayId",
    "gatewayUrl",
    "publicBaseUrl",
    "e2eePrivateKeyPkcs8Base64",
    "e2eePublicKeyRawBase64Url",
  ]);
  if (
    Object.keys(record).some((key) => !allowedFields.has(key))
    || record.version !== 1
    || typeof record.installationId !== "string"
    || !/^ri-[a-f0-9]{32}$/.test(record.installationId)
    || typeof record.installationSecret !== "string"
    || !/^[A-Za-z0-9_-]{32,128}$/.test(record.installationSecret)
    || typeof record.gatewayToken !== "string"
    || !/^[A-Za-z0-9_-]{16,128}$/.test(record.gatewayToken)
  ) {
    throw new Error("gateway_relay_identity_invalid");
  }
  const enrollmentValues = [
    record.gatewayId,
    record.gatewayUrl,
    record.publicBaseUrl,
  ];
  if (enrollmentValues.some((item) => item !== undefined)
    && enrollmentValues.some((item) => typeof item !== "string" || !item)) {
    throw new Error("gateway_relay_identity_invalid");
  }
  const e2eeValues = [
    record.e2eePrivateKeyPkcs8Base64,
    record.e2eePublicKeyRawBase64Url,
  ];
  if (e2eeValues.some((item) => item !== undefined)
    && e2eeValues.some((item) => typeof item !== "string" || !item)) {
    throw new Error("gateway_relay_identity_invalid");
  }
  const identity: GatewayRelayIdentity = {
    version: 1,
    installationId: record.installationId,
    installationSecret: record.installationSecret,
    gatewayToken: record.gatewayToken,
  };
  if (
    typeof record.e2eePrivateKeyPkcs8Base64 === "string"
    && typeof record.e2eePublicKeyRawBase64Url === "string"
  ) {
    const pair: RelayE2eeIdentityKeyPair = {
      privateKeyPkcs8Base64: record.e2eePrivateKeyPkcs8Base64,
      publicKeyRawBase64Url: record.e2eePublicKeyRawBase64Url,
    };
    if (!validateE2eeIdentityKeyPair(pair)) {
      throw new Error("gateway_relay_identity_invalid");
    }
    identity.e2eePrivateKeyPkcs8Base64 = pair.privateKeyPkcs8Base64;
    identity.e2eePublicKeyRawBase64Url = pair.publicKeyRawBase64Url;
  }
  if (typeof record.gatewayId === "string") {
    if (!/^gw-[a-f0-9]{16}$/.test(record.gatewayId)) {
      throw new Error("gateway_relay_identity_invalid");
    }
    try {
      identity.gatewayUrl = normalizeGatewayRelayUrl(String(record.gatewayUrl));
      identity.publicBaseUrl = normalizeGatewayRelayPublicBaseUrl(
        String(record.publicBaseUrl),
        record.gatewayId,
      );
    } catch {
      throw new Error("gateway_relay_identity_invalid");
    }
    identity.gatewayId = record.gatewayId;
  }
  return identity;
}
