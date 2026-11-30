import { FeishuBindingStore } from "./feishu-binding-store.js";
import {
  feishuIdentityKey,
  parseFeishuChannelConfig,
} from "./feishu-channel-config.js";
import type {
  PublicChannelPluginStatus,
} from "./channel-plugin-manager.js";
import type {
  PluginInboundMessage,
  PluginResponseMessage,
} from "./channel-plugin-ipc.js";
import { publicNotificationChannel } from "./notification-channel-public.js";
import type { NotificationChannel } from "./notification.js";
import { OFFICIAL_CHANNEL_PLUGINS } from "./channel-plugin-protocol.js";
import type { ScheduleStore } from "./schedule-store.js";

const EXACT_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export interface ChannelPluginRouteResult {
  statusCode: number;
  body: Record<string, unknown>;
}

export interface ChannelPluginRouteRequest {
  method: string;
  pathname: string;
  body?: unknown;
}

export interface ChannelPluginRouteManager {
  listStatuses(): PublicChannelPluginStatus[];
  status(pluginId: "feishu"): PublicChannelPluginStatus;
  isInstalled(pluginId: "feishu"): boolean;
  install(pluginId: "feishu", version: string): Promise<PublicChannelPluginStatus>;
  enable(pluginId: "feishu"): Promise<PublicChannelPluginStatus>;
  disable(pluginId: "feishu"): Promise<PublicChannelPluginStatus>;
  uninstall(pluginId: "feishu"): Promise<void>;
  refreshChannel(channelId: string): Promise<void>;
  sendMessage(
    channelId: string,
    chatId: string,
    text: string,
  ): Promise<PluginResponseMessage>;
}

export interface ChannelPluginRouteOptions {
  manager: ChannelPluginRouteManager;
  store: ScheduleStore;
  bindingStore: FeishuBindingStore;
  now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function decodePart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new Error("channel_plugin_path_invalid");
  }
}

function requiredString(value: unknown, errorCode: string): string {
  if (typeof value !== "string" || !value.trim() || [...value.trim()].length > 512) {
    throw new Error(errorCode);
  }
  return value.trim();
}

function errorResult(error: unknown): ChannelPluginRouteResult {
  const code = error instanceof Error ? error.message : "channel_plugin_request_failed";
  const statusCode = code.includes("not_found")
    ? 404
    : code.includes("operation_in_progress") || code.includes("already_exists") || code.includes("channels_exist")
    ? 409
    : code.includes("npm_") || code.includes("connect_failed")
    ? 502
    : 400;
  return { statusCode, body: { ok: false, error: code } };
}

export function isAuthenticatedChannelPluginRoute(pathname: string): boolean {
  return pathname === "/channel-plugins"
    || pathname.startsWith("/channel-plugins/")
    || /\/notification-channels\/[^/]+\/feishu\/(binding-code|allowlist|admins)/.test(pathname);
}

export class ChannelPluginRouteService {
  private readonly now: () => Date;

  constructor(private readonly options: ChannelPluginRouteOptions) {
    this.now = options.now ?? (() => new Date());
  }

  async handle(
    request: ChannelPluginRouteRequest,
  ): Promise<ChannelPluginRouteResult | undefined> {
    if (!isAuthenticatedChannelPluginRoute(request.pathname)) return undefined;
    try {
      return await this.handleInternal(request);
    } catch (error) {
      return errorResult(error);
    }
  }

  async tryBindAdministrator(message: PluginInboundMessage): Promise<boolean> {
    if (message.chatType !== "p2p") return false;
    const binding = this.options.bindingStore.consume(
      message.text,
      message.channelId,
    );
    if (!binding) return false;
    const channel = this.requireFeishuChannel(binding.channelId);
    const admins = [
      ...channel.feishu!.admins.filter(
        (admin) => admin.openId !== message.senderOpenId,
      ),
      {
        openId: message.senderOpenId,
        chatId: message.chatId,
        ...(message.senderName ? { displayName: message.senderName } : {}),
      },
    ];
    const config = parseFeishuChannelConfig({
      admins,
      allowedUserOpenIds: [
        ...channel.feishu!.allowedUserOpenIds,
        message.senderOpenId,
      ],
    }, channel.feishu);
    this.options.store.saveChannel({
      ...channel,
      recipientId: channel.recipientId ?? message.chatId,
      status: "pending",
      feishu: config,
      updatedAt: this.now().toISOString(),
    });
    await this.options.manager.refreshChannel(channel.id);
    await this.options.manager.sendMessage(
      channel.id,
      message.chatId,
      "飞书管理员绑定成功。",
    ).catch(() => undefined);
    return true;
  }

  private async handleInternal(
    request: ChannelPluginRouteRequest,
  ): Promise<ChannelPluginRouteResult> {
    const { method, pathname } = request;
    if (pathname === "/channel-plugins" && method === "GET") {
      return {
        statusCode: 200,
        body: { ok: true, plugins: this.options.manager.listStatuses() },
      };
    }

    const lifecycle = pathname.match(
      /^\/channel-plugins\/(feishu)\/(install|update|enable|disable)$/,
    );
    if (lifecycle && method === "POST") {
      const pluginId = lifecycle[1] as "feishu";
      const action = lifecycle[2];
      if (action === "install" || action === "update") {
        const body = isRecord(request.body) ? request.body : {};
        const version = body.version === undefined
          ? OFFICIAL_CHANNEL_PLUGINS.feishu.recommendedVersion
          : requiredString(body.version, "channel_plugin_version_invalid");
        if (!EXACT_SEMVER_PATTERN.test(version)) {
          throw new Error("channel_plugin_version_invalid");
        }
        const plugin = await this.options.manager.install(pluginId, version);
        return { statusCode: 200, body: { ok: true, plugin } };
      }
      const plugin = action === "enable"
        ? await this.options.manager.enable(pluginId)
        : await this.options.manager.disable(pluginId);
      return { statusCode: 200, body: { ok: true, plugin } };
    }

    if (pathname === "/channel-plugins/feishu" && method === "DELETE") {
      await this.options.manager.uninstall("feishu");
      return { statusCode: 200, body: { ok: true, pluginId: "feishu" } };
    }

    const binding = pathname.match(
      /^\/notification-channels\/([^/]+)\/feishu\/binding-code$/,
    );
    if (binding && method === "POST") {
      if (!this.options.manager.isInstalled("feishu")) {
        throw new Error("feishu_plugin_not_installed");
      }
      const channel = this.requireFeishuChannel(decodePart(binding[1]!));
      const code = this.options.bindingStore.create(channel.id);
      return {
        statusCode: 201,
        body: { ok: true, code: code.code, expiresAt: code.expiresAt },
      };
    }

    const allowlist = pathname.match(
      /^\/notification-channels\/([^/]+)\/feishu\/allowlist$/,
    );
    if (allowlist && method === "POST") {
      const channel = this.requireFeishuChannel(decodePart(allowlist[1]!));
      const body = isRecord(request.body) ? request.body : {};
      const kind = body.kind;
      const id = requiredString(body.id, "feishu_allowlist_invalid");
      if (kind !== "user" && kind !== "chat") {
        throw new Error("feishu_allowlist_invalid");
      }
      const config = parseFeishuChannelConfig(kind === "user"
        ? { allowedUserOpenIds: [...channel.feishu!.allowedUserOpenIds, id] }
        : { allowedChatIds: [...channel.feishu!.allowedChatIds, id] }, channel.feishu);
      const updated = this.options.store.saveChannel({
        ...channel,
        feishu: config,
        updatedAt: this.now().toISOString(),
      });
      return {
        statusCode: 200,
        body: { ok: true, channel: publicNotificationChannel(updated) },
      };
    }

    const allowlistDelete = pathname.match(
      /^\/notification-channels\/([^/]+)\/feishu\/allowlist\/(user|chat)\/([^/]+)$/,
    );
    if (allowlistDelete && method === "DELETE") {
      const channel = this.requireFeishuChannel(decodePart(allowlistDelete[1]!));
      const kind = allowlistDelete[2] as "user" | "chat";
      const key = decodePart(allowlistDelete[3]!);
      const config = parseFeishuChannelConfig(kind === "user"
        ? {
            allowedUserOpenIds: channel.feishu!.allowedUserOpenIds.filter(
              (id) => feishuIdentityKey("user", id) !== key,
            ),
          }
        : {
            allowedChatIds: channel.feishu!.allowedChatIds.filter(
              (id) => feishuIdentityKey("chat", id) !== key,
            ),
          }, channel.feishu);
      const updated = this.options.store.saveChannel({
        ...channel,
        feishu: config,
        updatedAt: this.now().toISOString(),
      });
      return {
        statusCode: 200,
        body: { ok: true, channel: publicNotificationChannel(updated) },
      };
    }

    const adminDelete = pathname.match(
      /^\/notification-channels\/([^/]+)\/feishu\/admins\/([^/]+)$/,
    );
    if (adminDelete && method === "DELETE") {
      const channel = this.requireFeishuChannel(decodePart(adminDelete[1]!));
      const key = decodePart(adminDelete[2]!);
      const admins = channel.feishu!.admins.filter(
        (admin) => feishuIdentityKey("admin", admin.openId) !== key,
      );
      const config = parseFeishuChannelConfig({ admins }, channel.feishu);
      const recipientStillValid = admins.some(
        (admin) => admin.chatId === channel.recipientId,
      );
      const updated = this.options.store.saveChannel({
        ...channel,
        recipientId: recipientStillValid ? channel.recipientId : admins[0]?.chatId,
        feishu: config,
        updatedAt: this.now().toISOString(),
      });
      return {
        statusCode: 200,
        body: { ok: true, channel: publicNotificationChannel(updated) },
      };
    }

    return { statusCode: 404, body: { ok: false, error: "not_found" } };
  }

  private requireFeishuChannel(channelId: string): NotificationChannel {
    const channel = this.options.store.getChannel(channelId);
    if (!channel || channel.type !== "feishu" || !channel.feishu) {
      throw new Error("notification_channel_not_found");
    }
    return channel;
  }
}
