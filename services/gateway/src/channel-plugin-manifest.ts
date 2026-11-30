import fs from "node:fs";
import path from "node:path";
import {
  CHANNEL_PLUGIN_CAPABILITIES,
  OFFICIAL_CHANNEL_PLUGINS,
  type ChannelPluginCapability,
  type ChannelPluginManifest,
  type OfficialChannelPluginId,
  type ValidatedChannelPluginManifest,
} from "./channel-plugin-protocol.js";

interface ValidateChannelPluginManifestOptions {
  packageName: string;
  installRoot: string;
  manifest: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOfficialPluginId(value: unknown): value is OfficialChannelPluginId {
  return typeof value === "string" && value in OFFICIAL_CHANNEL_PLUGINS;
}

function parseCapabilities(value: unknown): ChannelPluginCapability[] {
  if (!Array.isArray(value)) {
    throw new Error("channel_plugin_capabilities_invalid");
  }
  const capabilities = value.filter(
    (entry): entry is ChannelPluginCapability =>
      typeof entry === "string"
      && CHANNEL_PLUGIN_CAPABILITIES.includes(entry as ChannelPluginCapability),
  );
  if (
    capabilities.length !== value.length
    || new Set(capabilities).size !== CHANNEL_PLUGIN_CAPABILITIES.length
    || CHANNEL_PLUGIN_CAPABILITIES.some((entry) => !capabilities.includes(entry))
  ) {
    throw new Error("channel_plugin_capabilities_invalid");
  }
  return capabilities;
}

function resolveContainedEntry(installRoot: string, entry: string): {
  installRoot: string;
  entryPath: string;
} {
  if (
    entry.length === 0
    || entry.includes("\0")
    || path.isAbsolute(entry)
  ) {
    throw new Error("channel_plugin_entry_invalid");
  }
  const lexicalEntryPath = path.resolve(installRoot, entry);
  const lexicalRelative = path.relative(path.resolve(installRoot), lexicalEntryPath);
  if (
    lexicalRelative.length === 0
    || lexicalRelative.startsWith(`..${path.sep}`)
    || lexicalRelative === ".."
    || path.isAbsolute(lexicalRelative)
  ) {
    throw new Error("channel_plugin_entry_invalid");
  }

  let realInstallRoot: string;
  let realEntryPath: string;
  try {
    realInstallRoot = fs.realpathSync(installRoot);
    realEntryPath = fs.realpathSync(lexicalEntryPath);
  } catch {
    throw new Error("channel_plugin_entry_missing");
  }
  const realRelative = path.relative(realInstallRoot, realEntryPath);
  if (
    realRelative.length === 0
    || realRelative.startsWith(`..${path.sep}`)
    || realRelative === ".."
    || path.isAbsolute(realRelative)
  ) {
    throw new Error("channel_plugin_entry_outside_root");
  }
  if (!fs.statSync(realEntryPath).isFile()) {
    throw new Error("channel_plugin_entry_invalid");
  }
  return { installRoot: realInstallRoot, entryPath: realEntryPath };
}

export function validateOfficialChannelPluginManifest(
  options: ValidateChannelPluginManifestOptions,
): ValidatedChannelPluginManifest {
  if (!isRecord(options.manifest) || !isOfficialPluginId(options.manifest.id)) {
    throw new Error("channel_plugin_manifest_invalid");
  }
  const definition = OFFICIAL_CHANNEL_PLUGINS[options.manifest.id];
  if (options.packageName !== definition.packageName) {
    throw new Error("channel_plugin_package_not_allowed");
  }
  if (
    options.manifest.name !== definition.name
    || options.manifest.apiVersion !== definition.apiVersion
    || typeof options.manifest.entry !== "string"
  ) {
    throw new Error("channel_plugin_manifest_invalid");
  }
  const capabilities = parseCapabilities(options.manifest.capabilities);
  const resolved = resolveContainedEntry(
    options.installRoot,
    options.manifest.entry,
  );
  const manifest: ChannelPluginManifest = {
    id: options.manifest.id,
    name: options.manifest.name,
    apiVersion: options.manifest.apiVersion,
    entry: options.manifest.entry,
    capabilities,
  };
  return {
    ...manifest,
    packageName: options.packageName,
    ...resolved,
  };
}

