import {
  CodexAppServerRequestError,
  type CodexAppServerClient,
} from "./codex-app-server-client.js";

export interface CodexMemorySettings {
  supported: boolean;
  enabled: boolean;
  useMemories: boolean;
  generateMemories: boolean;
  disableOnExternalContext: boolean;
}

export interface CodexMemorySettingsInput {
  enabled?: unknown;
  useMemories?: unknown;
  generateMemories?: unknown;
  disableOnExternalContext?: unknown;
}

const DEFAULT_SETTINGS: CodexMemorySettings = {
  supported: true,
  enabled: false,
  useMemories: true,
  generateMemories: true,
  disableOnExternalContext: false,
};

export class CodexMemoryUnsupportedError extends Error {
  constructor() {
    super("当前 Codex 版本不支持记忆管理，请升级 Gateway。");
    this.name = "CodexMemoryUnsupportedError";
  }
}

export class CodexMemoryService {
  private mutationQueue: Promise<unknown> = Promise.resolve();

  constructor(private readonly appServerClient: CodexAppServerClient) {}

  async getSettings(): Promise<CodexMemorySettings> {
    try {
      const response = await this.appServerClient.readConfig();
      return memorySettingsFromConfig(response.config);
    } catch (error) {
      if (isUnsupportedMemoryMethod(error)) {
        return { ...DEFAULT_SETTINGS, supported: false };
      }
      throw error;
    }
  }

  async saveSettings(
    input: CodexMemorySettingsInput,
  ): Promise<CodexMemorySettings> {
    return await this.enqueueMutation(async () => {
      const current = await this.getSettings();
      if (!current.supported) {
        throw new CodexMemoryUnsupportedError();
      }
      const next = normalizeMemorySettingsInput(input, current);
      try {
        await this.appServerClient.writeConfigValues([
          { keyPath: "features.memories", value: next.enabled },
          { keyPath: "memories.use_memories", value: next.useMemories },
          {
            keyPath: "memories.generate_memories",
            value: next.generateMemories,
          },
          {
            keyPath: "memories.disable_on_external_context",
            value: next.disableOnExternalContext,
          },
        ]);
      } catch (error) {
        if (isUnsupportedMemoryMethod(error)) {
          throw new CodexMemoryUnsupportedError();
        }
        throw error;
      }
      return next;
    });
  }

  async resetMemory(): Promise<void> {
    await this.enqueueMutation(async () => {
      try {
        await this.appServerClient.resetMemory();
      } catch (error) {
        if (isUnsupportedMemoryMethod(error)) {
          throw new CodexMemoryUnsupportedError();
        }
        throw error;
      }
    });
  }

  private async enqueueMutation<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.mutationQueue.then(operation, operation);
    this.mutationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return await next;
  }
}

export function memorySettingsFromConfig(
  config: Record<string, unknown> | undefined,
): CodexMemorySettings {
  const features = asRecord(config?.features);
  const memories = asRecord(config?.memories);
  return {
    supported: true,
    enabled: readBoolean(features.memories, false),
    useMemories: readBoolean(memories.use_memories, true),
    generateMemories: readBoolean(memories.generate_memories, true),
    disableOnExternalContext: readBoolean(
      memories.disable_on_external_context
        ?? memories.no_memories_if_mcp_or_web_search,
      false,
    ),
  };
}

export function normalizeMemorySettingsInput(
  input: CodexMemorySettingsInput,
  current: CodexMemorySettings = DEFAULT_SETTINGS,
): CodexMemorySettings {
  return {
    supported: true,
    enabled: optionalBoolean(input.enabled, current.enabled, "enabled"),
    useMemories: optionalBoolean(
      input.useMemories,
      current.useMemories,
      "useMemories",
    ),
    generateMemories: optionalBoolean(
      input.generateMemories,
      current.generateMemories,
      "generateMemories",
    ),
    disableOnExternalContext: optionalBoolean(
      input.disableOnExternalContext,
      current.disableOnExternalContext,
      "disableOnExternalContext",
    ),
  };
}

function optionalBoolean(
  value: unknown,
  fallback: boolean,
  field: string,
): boolean {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new Error(`${field} 必须是布尔值`);
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function isUnsupportedMemoryMethod(error: unknown): boolean {
  if (error instanceof CodexAppServerRequestError && error.code === -32601) {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /method not found|unknown method/i.test(message);
}
