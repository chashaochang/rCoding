import http from "node:http";
import https from "node:https";
import {
  normalizeGatewayRelayPublicBaseUrl,
  normalizeGatewayRelayUrl,
} from "./config.js";
import type {
  GatewayRelayEnrollmentResult,
  GatewayRelayIdentity,
} from "./relay-identity-store.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_RESPONSE_BYTES = 16 * 1024;

export class GatewayRelayEnrollmentError extends Error {
  constructor(
    public readonly code: string,
    public readonly statusCode?: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(code);
  }
}

export class GatewayRelayEnrollmentClient {
  private readonly timeoutMs: number;
  private readonly maxResponseBytes: number;

  constructor(options: {
    timeoutMs?: number;
    maxResponseBytes?: number;
  } = {}) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  }

  async enroll(input: {
    relayUrl: string;
    gatewayVersion: string;
    identity: GatewayRelayIdentity;
    signal?: AbortSignal;
  }): Promise<GatewayRelayEnrollmentResult> {
    const enrollmentUrl = new URL(deriveRelayEnrollmentUrl(input.relayUrl));
    const body = Buffer.from(JSON.stringify({
      version: 1,
      installationId: input.identity.installationId,
      installationSecret: input.identity.installationSecret,
      gatewayToken: input.identity.gatewayToken,
      gatewayVersion: input.gatewayVersion,
    }));
    const response = await requestEnrollment({
      url: enrollmentUrl,
      body,
      timeoutMs: this.timeoutMs,
      maxResponseBytes: this.maxResponseBytes,
      signal: input.signal,
    });
    const contentType = response.contentType
      ?.split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      throw new GatewayRelayEnrollmentError(
        "gateway_relay_enrollment_response_invalid",
        response.statusCode,
      );
    }
    const decoded = parseJson(response.body);
    if (response.statusCode !== 200 && response.statusCode !== 201) {
      const code = enrollmentErrorCode(decoded);
      throw new GatewayRelayEnrollmentError(
        code,
        response.statusCode,
        parseRetryAfter(response.retryAfter),
      );
    }
    return normalizeEnrollmentResult(decoded);
  }
}

export function deriveRelayEnrollmentUrl(relayUrl: string): string {
  const normalized = new URL(normalizeGatewayRelayUrl(relayUrl));
  normalized.protocol = normalized.protocol === "wss:" ? "https:" : "http:";
  normalized.pathname = "/relay/enrollments";
  return normalized.toString();
}

async function requestEnrollment(options: {
  url: URL;
  body: Buffer;
  timeoutMs: number;
  maxResponseBytes: number;
  signal?: AbortSignal;
}): Promise<{
  statusCode: number;
  body: Buffer;
  contentType?: string;
  retryAfter?: string;
}> {
  return new Promise((resolve, reject) => {
    const requester = options.url.protocol === "https:" ? https : http;
    const request = requester.request(options.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(options.body.length),
        accept: "application/json",
      },
      signal: options.signal,
    }, (response) => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk) => {
        const buffer = Buffer.from(chunk);
        bytes += buffer.length;
        if (bytes > options.maxResponseBytes) {
          response.destroy(new Error("gateway_relay_enrollment_response_too_large"));
          return;
        }
        chunks.push(buffer);
      });
      response.on("end", () => resolve({
        statusCode: response.statusCode ?? 0,
        body: Buffer.concat(chunks),
        contentType: Array.isArray(response.headers["content-type"])
          ? response.headers["content-type"][0]
          : response.headers["content-type"],
        retryAfter: Array.isArray(response.headers["retry-after"])
          ? response.headers["retry-after"][0]
          : response.headers["retry-after"],
      }));
      response.on("error", (error) => {
        reject(new GatewayRelayEnrollmentError(
          safeEnrollmentErrorCode(error),
        ));
      });
    });
    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new Error("gateway_relay_enrollment_timeout"));
    });
    request.on("error", (error) => {
      if (error instanceof GatewayRelayEnrollmentError) {
        reject(error);
        return;
      }
      reject(new GatewayRelayEnrollmentError(
        safeEnrollmentErrorCode(error),
      ));
    });
    request.end(options.body);
  });
}

function parseJson(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    throw new GatewayRelayEnrollmentError("gateway_relay_enrollment_response_invalid");
  }
}

function normalizeEnrollmentResult(value: unknown): GatewayRelayEnrollmentResult {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GatewayRelayEnrollmentError("gateway_relay_enrollment_response_invalid");
  }
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 3
    || !/^gw-[a-f0-9]{16}$/.test(String(record.gatewayId ?? ""))
    || typeof record.gatewayUrl !== "string"
    || typeof record.publicBaseUrl !== "string"
  ) {
    throw new GatewayRelayEnrollmentError("gateway_relay_enrollment_response_invalid");
  }
  try {
    return {
      gatewayId: String(record.gatewayId),
      gatewayUrl: normalizeGatewayRelayUrl(record.gatewayUrl),
      publicBaseUrl: normalizeGatewayRelayPublicBaseUrl(
        record.publicBaseUrl,
        String(record.gatewayId),
      ),
    };
  } catch {
    throw new GatewayRelayEnrollmentError("gateway_relay_enrollment_response_invalid");
  }
}

function enrollmentErrorCode(value: unknown): string {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const code = (value as Record<string, unknown>).error;
    if (typeof code === "string" && /^[a-z0-9_]{1,80}$/.test(code)) {
      return code;
    }
  }
  return "gateway_relay_enrollment_unavailable";
}

function parseRetryAfter(value: string | undefined): number | undefined {
  if (!value || !/^\d+$/.test(value)) {
    return undefined;
  }
  const seconds = Number.parseInt(value, 10);
  return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
}

function safeEnrollmentErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^gateway_relay_enrollment_[a-z0-9_]{1,64}$/.test(message)
    ? message
    : "gateway_relay_enrollment_unavailable";
}
