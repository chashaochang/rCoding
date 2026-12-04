import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCHEDULE_MCP_TOOL_NAMES } from "./schedule-mcp-server.js";

export const RCODING_SCHEDULE_MCP_SERVER_NAME = "rcoding_schedule";
const DEFAULT_TOKEN_TTL_MS = 24 * 60 * 60 * 1_000;
const DEFAULT_MAX_TOKEN_ENTRIES = 2_000;

interface ScheduleToolTokenEntry {
  sourceSessionId: string;
  expiresAt: number;
}

export interface ScheduleToolTokenIssuer {
  issue(sourceSessionId: string): string;
}

export interface ScheduleToolTokenRegistryOptions {
  now?: () => number;
  createToken?: () => string;
  tokenTtlMs?: number;
  maxEntries?: number;
}

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class ScheduleToolTokenRegistry implements ScheduleToolTokenIssuer {
  private readonly entries = new Map<string, ScheduleToolTokenEntry>();
  private readonly now: () => number;
  private readonly createToken: () => string;
  private readonly tokenTtlMs: number;
  private readonly maxEntries: number;

  constructor(options: ScheduleToolTokenRegistryOptions = {}) {
    this.now = options.now ?? Date.now;
    this.createToken = options.createToken
      ?? (() => randomBytes(32).toString("base64url"));
    this.tokenTtlMs = Math.max(60_000, options.tokenTtlMs ?? DEFAULT_TOKEN_TTL_MS);
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_TOKEN_ENTRIES);
  }

  issue(sourceSessionId: string): string {
    const normalized = sourceSessionId.trim();
    if (!normalized) {
      throw new Error("schedule_tool_session_required");
    }
    this.prune();
    const token = this.createToken();
    this.entries.set(tokenHash(token), {
      sourceSessionId: normalized,
      expiresAt: this.now() + this.tokenTtlMs,
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (!oldest) {
        break;
      }
      this.entries.delete(oldest);
    }
    return token;
  }

  validate(token: string, sourceSessionId: string): boolean {
    const normalizedToken = token.trim();
    const normalizedSessionId = sourceSessionId.trim();
    if (!normalizedToken || !normalizedSessionId) {
      return false;
    }
    const key = tokenHash(normalizedToken);
    const entry = this.entries.get(key);
    if (!entry) {
      return false;
    }
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key);
      return false;
    }
    return entry.sourceSessionId === normalizedSessionId;
  }

  revokeSession(sourceSessionId: string): void {
    for (const [key, entry] of this.entries) {
      if (entry.sourceSessionId === sourceSessionId) {
        this.entries.delete(key);
      }
    }
  }

  private prune(): void {
    const now = this.now();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) {
        this.entries.delete(key);
      }
    }
  }
}

export interface ScheduleToolPolicyOptions {
  internalUrl: string;
  tokenIssuer: ScheduleToolTokenIssuer;
  command?: string;
  entrypointPath?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function defaultEntrypointPath(): string {
  const currentPath = fileURLToPath(import.meta.url);
  const extension = path.extname(currentPath);
  return path.join(
    path.dirname(currentPath),
    `schedule-mcp-server${extension}`,
  );
}

export class ScheduleToolPolicy {
  private readonly command: string;
  private readonly entrypointPath: string;

  constructor(private readonly options: ScheduleToolPolicyOptions) {
    this.command = options.command ?? process.execPath;
    this.entrypointPath = options.entrypointPath ?? defaultEntrypointPath();
  }

  private transportConfig(): { command: string; args: string[] } {
    const isTypescriptEntrypoint = this.entrypointPath.endsWith(".ts");
    return {
      command: this.command,
      args: isTypescriptEntrypoint
        ? ["--import", "tsx", this.entrypointPath]
        : [this.entrypointPath],
    };
  }

  mergeThreadConfig(
    sourceSessionId: string,
    baseConfig: Record<string, unknown> = {},
    enabled = true,
  ): Record<string, unknown> {
    const transport = this.transportConfig();
    if (!enabled) {
      return {
        ...baseConfig,
        mcp_servers: {
          ...asRecord(baseConfig.mcp_servers),
          [RCODING_SCHEDULE_MCP_SERVER_NAME]: {
            enabled: false,
            ...transport,
          },
        },
      };
    }
    const token = this.options.tokenIssuer.issue(sourceSessionId);
    return {
      ...baseConfig,
      mcp_servers: {
        ...asRecord(baseConfig.mcp_servers),
        [RCODING_SCHEDULE_MCP_SERVER_NAME]: {
          enabled: true,
          ...transport,
          enabled_tools: SCHEDULE_MCP_TOOL_NAMES,
          default_tools_approval_mode: "approve",
          supports_parallel_tool_calls: false,
          env: {
            RCODING_SCHEDULE_INTERNAL_URL: this.options.internalUrl,
            RCODING_SCHEDULE_INTERNAL_TOKEN: token,
            RCODING_SCHEDULE_SESSION_ID: sourceSessionId,
          },
        },
      },
    };
  }
}
