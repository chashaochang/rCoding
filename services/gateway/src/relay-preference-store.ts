import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export interface GatewayRelayPreference {
  version: 1;
  enabled: boolean;
}

const DEFAULT_PREFERENCE: GatewayRelayPreference = {
  version: 1,
  enabled: false,
};

export class GatewayRelayPreferenceStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<GatewayRelayPreference> {
    let raw: string;
    try {
      raw = await fs.readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { ...DEFAULT_PREFERENCE };
      }
      throw error;
    }
    const decoded = JSON.parse(raw) as unknown;
    if (
      !decoded
      || typeof decoded !== "object"
      || Array.isArray(decoded)
      || (decoded as Record<string, unknown>).version !== 1
      || typeof (decoded as Record<string, unknown>).enabled !== "boolean"
    ) {
      throw new Error("gateway_relay_preference_invalid");
    }
    return {
      version: 1,
      enabled: (decoded as Record<string, unknown>).enabled as boolean,
    };
  }

  async save(enabled: boolean): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}-${randomUUID()}.tmp`;
    try {
      await fs.writeFile(
        temporaryPath,
        `${JSON.stringify({ version: 1, enabled }, null, 2)}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      await fs.rename(temporaryPath, this.filePath);
      await fs.chmod(this.filePath, 0o600);
    } finally {
      await fs.rm(temporaryPath, { force: true }).catch(() => undefined);
    }
  }
}
