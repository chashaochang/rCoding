import { OFFICIAL_CHANNEL_PLUGINS } from "./channel-plugin-protocol.js";

export interface InstalledChannelPluginState {
  id: "feishu";
  packageName: "@rcodex-lab/channel-feishu";
  version: string;
  integrity: string;
  enabled: boolean;
  installedAt: string;
  updatedAt: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIsoDate(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && Number.isFinite(Date.parse(value));
}

function parseInstalledChannelPluginState(
  value: unknown,
): InstalledChannelPluginState | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const official = OFFICIAL_CHANNEL_PLUGINS.feishu;
  if (
    value.id !== official.id
    || value.packageName !== official.packageName
    || typeof value.version !== "string"
    || value.version.length === 0
    || typeof value.integrity !== "string"
    || value.integrity.length === 0
    || typeof value.enabled !== "boolean"
    || !isIsoDate(value.installedAt)
    || !isIsoDate(value.updatedAt)
  ) {
    return undefined;
  }
  return {
    id: official.id,
    packageName: official.packageName,
    version: value.version,
    integrity: value.integrity,
    enabled: value.enabled,
    installedAt: value.installedAt,
    updatedAt: value.updatedAt,
  };
}

export function normalizeInstalledChannelPluginStates(
  value: unknown,
): InstalledChannelPluginState[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: InstalledChannelPluginState[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const state = parseInstalledChannelPluginState(entry);
    if (!state || seen.has(state.id)) {
      continue;
    }
    seen.add(state.id);
    result.push(state);
  }
  return result;
}

