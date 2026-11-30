import type { GatewayRelayConfig } from "./config.js";
import type {
  GatewayRelayConnectionState,
} from "./relay-client.js";
import type {
  GatewayRelayEnrollmentResult,
  GatewayRelayIdentity,
} from "./relay-identity-store.js";
import {
  isEnrolledRelayIdentity,
  getRelayIdentityE2eeKeyPair,
} from "./relay-identity-store.js";
import { computeE2eeSafetyNumber } from "./relay-e2ee.js";
import type { GatewayRelayPreference } from "./relay-preference-store.js";

export interface GatewayRelayPreferencePersistence {
  load(): Promise<GatewayRelayPreference>;
  save(enabled: boolean): Promise<void>;
}

export interface GatewayRelayIdentityPersistence {
  loadOrCreate(legacyConfig?: GatewayRelayConfig): Promise<GatewayRelayIdentity>;
  saveEnrollment(
    identity: GatewayRelayIdentity,
    result: GatewayRelayEnrollmentResult,
  ): Promise<GatewayRelayIdentity>;
}

export interface GatewayRelayEnrollmentControl {
  enroll(input: {
    relayUrl: string;
    gatewayVersion: string;
    identity: GatewayRelayIdentity;
    signal?: AbortSignal;
  }): Promise<GatewayRelayEnrollmentResult>;
}

export interface GatewayRelayClientControl {
  start(): void;
  stop(): Promise<void>;
  getConnectionState(): GatewayRelayConnectionState;
}

export type GatewayRelayClientFactory = (
  identity: GatewayRelayIdentity & Required<Pick<
    GatewayRelayIdentity,
    "gatewayId" | "gatewayUrl" | "publicBaseUrl"
  >>,
) => GatewayRelayClientControl;

export interface GatewayRelayE2eePublicInfo {
  enabled: true;
  gatewayId: string;
  publicKey: string;
  safetyNumber: string;
}

export interface GatewayRelayControlStatus {
  configured: boolean;
  enabled: boolean;
  connectionState: GatewayRelayConnectionState
    | "disabled"
    | "unavailable"
    | "enrolling"
    | "enrollment_failed";
  gatewayId?: string;
  publicBaseUrl?: string;
  e2eeEnabled?: boolean;
  e2eePublicKey?: string;
  e2eeSafetyNumber?: string;
  lastErrorCode?: string;
}

export class GatewayRelayControlError extends Error {
  constructor(public readonly code: string) {
    super(code);
  }
}

type RelayControlPhase = "idle" | "enrolling" | "connecting" | "enrollment_failed";

export class GatewayRelayController {
  private enabled = false;
  private gatewayListening = false;
  private phase: RelayControlPhase = "idle";
  private identity: GatewayRelayIdentity | undefined;
  private client: GatewayRelayClientControl | undefined;
  private generation = 0;
  private enrollmentAbort: AbortController | undefined;
  private retryTimer: NodeJS.Timeout | undefined;
  private retryAttempt = 0;
  private lastErrorCode: string | undefined;
  private activeFlow: { generation: number; promise: Promise<void> } | undefined;
  private preferenceWrite: Promise<void> = Promise.resolve();

  constructor(private readonly options: {
    relayServiceUrl: string | undefined;
    legacyConfig?: GatewayRelayConfig;
    gatewayVersion: string;
    preferenceStore: GatewayRelayPreferencePersistence;
    identityStore: GatewayRelayIdentityPersistence;
    enrollmentClient: GatewayRelayEnrollmentControl;
    clientFactory: GatewayRelayClientFactory;
  }) {}

  async loadPreference(): Promise<void> {
    const preference = await this.options.preferenceStore.load();
    this.enabled = preference.enabled;
  }

  async activateAfterGatewayListen(): Promise<void> {
    if (this.gatewayListening) {
      return;
    }
    this.gatewayListening = true;
    if (this.enabled && this.isConfigured()) {
      await this.startEnableFlow(this.generation);
    }
  }

  async setEnabled(enabled: boolean): Promise<GatewayRelayControlStatus> {
    if (!enabled) {
      return this.disable();
    }
    if (!this.isConfigured()) {
      throw new GatewayRelayControlError("gateway_relay_not_configured");
    }

    this.cancelPendingWork();
    const generation = ++this.generation;
    this.enabled = true;
    this.phase = "enrolling";
    this.lastErrorCode = undefined;
    try {
      await this.persistPreference(true);
    } catch (error) {
      if (generation === this.generation) {
        this.enabled = false;
        this.phase = "idle";
      }
      throw error;
    }
    if (generation === this.generation && this.gatewayListening) {
      await this.startEnableFlow(generation);
    }
    return this.getStatus();
  }

  async shutdown(): Promise<void> {
    ++this.generation;
    this.cancelPendingWork();
    const flow = this.activeFlow?.promise;
    if (flow) {
      await flow.catch(() => undefined);
    }
    await this.client?.stop();
  }

  getStatus(): GatewayRelayControlStatus {
    const configured = this.isConfigured();
    const visibleIdentity = this.identity ?? this.options.legacyConfig;
    const status: GatewayRelayControlStatus = {
      configured,
      enabled: this.enabled,
      connectionState: !configured
        ? "unavailable"
        : !this.enabled
          ? "disabled"
          : this.phase === "enrolling"
            ? "enrolling"
            : this.phase === "enrollment_failed"
              ? "enrollment_failed"
              : this.client?.getConnectionState() ?? "connecting",
    };
    if (visibleIdentity?.gatewayId) {
      status.gatewayId = visibleIdentity.gatewayId;
    }
    const publicBaseUrl = "publicBaseUrl" in (visibleIdentity ?? {})
      ? visibleIdentity?.publicBaseUrl
      : undefined;
    if (publicBaseUrl) {
      status.publicBaseUrl = publicBaseUrl;
    }
    const e2eeInfo = this.getE2eePublicInfo();
    if (e2eeInfo) {
      status.e2eeEnabled = true;
      status.e2eePublicKey = e2eeInfo.publicKey;
      status.e2eeSafetyNumber = e2eeInfo.safetyNumber;
    }
    if (this.lastErrorCode) {
      status.lastErrorCode = this.lastErrorCode;
    }
    return status;
  }

  getE2eePublicInfo(): GatewayRelayE2eePublicInfo | undefined {
    const gatewayId = this.identity?.gatewayId ?? this.options.legacyConfig?.gatewayId;
    const keyPair = getRelayIdentityE2eeKeyPair(this.identity);
    if (!gatewayId || !keyPair) {
      return undefined;
    }
    return {
      enabled: true,
      gatewayId,
      publicKey: keyPair.publicKeyRawBase64Url,
      safetyNumber: computeE2eeSafetyNumber(gatewayId, keyPair.publicKeyRawBase64Url),
    };
  }

  getPublicBaseUrlForConnection(): string | undefined {
    return this.enabled && this.identity && isEnrolledRelayIdentity(this.identity)
      ? this.identity.publicBaseUrl
      : this.enabled
        ? this.options.legacyConfig?.publicBaseUrl
        : undefined;
  }

  private isConfigured(): boolean {
    return Boolean(this.options.relayServiceUrl);
  }

  private async disable(): Promise<GatewayRelayControlStatus> {
    ++this.generation;
    this.enabled = false;
    this.phase = "idle";
    this.lastErrorCode = undefined;
    this.cancelPendingWork();
    // 关闭优先于持久化：用户操作后立即停止公网连接和重试。
    await this.client?.stop();
    await this.persistPreference(false);
    return this.getStatus();
  }

  private startEnableFlow(generation: number): Promise<void> {
    if (this.activeFlow?.generation === generation) {
      return this.activeFlow.promise;
    }
    const promise = this.ensureIdentityAndConnect(generation)
      .catch((error) => this.handleEnableFailure(error, generation))
      .finally(() => {
        if (this.activeFlow?.generation === generation) {
          this.activeFlow = undefined;
        }
      });
    this.activeFlow = { generation, promise };
    return promise;
  }

  private async ensureIdentityAndConnect(generation: number): Promise<void> {
    let identity = this.identity;
    if (!identity) {
      identity = await this.options.identityStore.loadOrCreate(
        this.options.legacyConfig,
      );
      if (!this.isGenerationActive(generation)) {
        return;
      }
      this.identity = identity;
    }

    if (!isEnrolledRelayIdentity(identity)) {
      this.phase = "enrolling";
      const abortController = new AbortController();
      this.enrollmentAbort = abortController;
      const enrollment = await this.options.enrollmentClient.enroll({
        relayUrl: this.options.relayServiceUrl!,
        gatewayVersion: this.options.gatewayVersion,
        identity,
        signal: abortController.signal,
      });
      if (this.enrollmentAbort === abortController) {
        this.enrollmentAbort = undefined;
      }
      if (!this.isGenerationActive(generation)) {
        return;
      }
      identity = await this.options.identityStore.saveEnrollment(identity, enrollment);
      if (!this.isGenerationActive(generation)) {
        return;
      }
      this.identity = identity;
    }

    if (!isEnrolledRelayIdentity(identity) || !this.isGenerationActive(generation)) {
      return;
    }
    this.phase = "connecting";
    this.lastErrorCode = undefined;
    this.retryAttempt = 0;
    if (!this.client) {
      this.client = this.options.clientFactory(identity);
    }
    this.client.start();
  }

  private handleEnableFailure(error: unknown, generation: number): void {
    if (!this.isGenerationActive(generation)) {
      return;
    }
    this.enrollmentAbort = undefined;
    const code = safeErrorCode(error);
    this.phase = "enrollment_failed";
    this.lastErrorCode = code;
    this.scheduleRetry(error, code, generation);
  }

  private scheduleRetry(error: unknown, code: string, generation: number): void {
    const noAutomaticRetry = new Set([
      "relay_gateway_disabled",
      "relay_gateway_capacity_reached",
      "relay_enrollment_identity_conflict",
    ]);
    if (noAutomaticRetry.has(code)) {
      return;
    }
    let delayMs: number;
    if (code === "relay_enrollment_rate_limited") {
      const retryAfterSeconds = Number(
        (error as { retryAfterSeconds?: unknown })?.retryAfterSeconds,
      );
      delayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
        ? Math.min(retryAfterSeconds * 1_000, 24 * 60 * 60 * 1_000)
        : 60 * 60 * 1_000;
    } else {
      this.retryAttempt += 1;
      delayMs = Math.min(2 ** (this.retryAttempt - 1) * 2_000, 5 * 60 * 1_000);
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (this.isGenerationActive(generation)) {
        void this.startEnableFlow(generation);
      }
    }, delayMs);
    this.retryTimer.unref?.();
  }

  private cancelPendingWork(): void {
    this.enrollmentAbort?.abort();
    this.enrollmentAbort = undefined;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    }
  }

  private isGenerationActive(generation: number): boolean {
    return this.enabled && generation === this.generation;
  }

  private persistPreference(enabled: boolean): Promise<void> {
    const next = this.preferenceWrite.then(
      () => this.options.preferenceStore.save(enabled),
    );
    this.preferenceWrite = next.then(() => undefined, () => undefined);
    return next;
  }
}

function safeErrorCode(error: unknown): string {
  const value = error && typeof error === "object" && "code" in error
    ? (error as { code?: unknown }).code
    : error instanceof Error
      ? error.message
      : undefined;
  return typeof value === "string" && /^[a-z0-9_]{1,80}$/.test(value)
    ? value
    : "gateway_relay_enrollment_unavailable";
}
