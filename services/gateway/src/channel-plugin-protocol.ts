export const CHANNEL_PLUGIN_HOST_API_VERSION = 1 as const;

export const CHANNEL_PLUGIN_CAPABILITIES = [
  "notification.outbound",
  "conversation.inbound",
  "approval.action",
] as const;

export type ChannelPluginCapability =
  (typeof CHANNEL_PLUGIN_CAPABILITIES)[number];

export const OFFICIAL_CHANNEL_PLUGINS = {
  feishu: {
    id: "feishu",
    name: "飞书",
    packageName: "@rcodex-lab/channel-feishu",
    recommendedVersion: "0.1.0",
    apiVersion: CHANNEL_PLUGIN_HOST_API_VERSION,
    capabilities: CHANNEL_PLUGIN_CAPABILITIES,
  },
} as const;

export type OfficialChannelPluginId = keyof typeof OFFICIAL_CHANNEL_PLUGINS;

export interface ChannelPluginManifest {
  id: OfficialChannelPluginId;
  name: string;
  apiVersion: typeof CHANNEL_PLUGIN_HOST_API_VERSION;
  entry: string;
  capabilities: ChannelPluginCapability[];
}

export interface ValidatedChannelPluginManifest extends ChannelPluginManifest {
  packageName: string;
  installRoot: string;
  entryPath: string;
}
