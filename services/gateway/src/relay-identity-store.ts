import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {
  normalizeGatewayRelayPublicBaseUrl,
  normalizeGatewayRelayUrl,
  type GatewayRelayConfig,
} from "./config.js";

export interface GatewayRelayIdentity {
  version: 1;
  installationId: string;
  installationSecret: string;
  gatewayToken: string;
  gatewayId?: string;
  gatewayUrl?: string;
  publicBaseUrl?: string;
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
      return existing;
    }
    const identity: GatewayRelayIdentity = {
      version: 1,
      installationId: `ri-${randomBytes(16).toString("hex")}`,
      installationSecret: randomBytes(32).toString("base64url"),
      gatewayToken: legacyConfig?.gatewayToken
        ?? randomBytes(32).toString("base64url"),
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
  const identity: GatewayRelayIdentity = {
    version: 1,
    installationId: record.installationId,
    installationSecret: record.installationSecret,
    gatewayToken: record.gatewayToken,
  };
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
