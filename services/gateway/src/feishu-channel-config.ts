import { createHash } from "node:crypto";
import type { NotificationChannel } from "./notification.js";

const MAX_FEISHU_ADMINS = 5;
const MAX_FEISHU_ALLOWED_USERS = 500;
const MAX_FEISHU_ALLOWED_CHATS = 500;

export interface FeishuChannelAdmin {
  openId: string;
  chatId: string;
  displayName?: string;
}

export interface FeishuChannelConfig {
  appId: string;
  appSecret: string;
  domain: "feishu" | "lark";
  botOpenId?: string;
  botName?: string;
  admins: FeishuChannelAdmin[];
  allowedUserOpenIds: string[];
  allowedChatIds: string[];
}

export interface PublicFeishuIdentity {
  key: string;
  idMasked: string;
  displayName?: string;
}

export interface PublicFeishuChannelConfig {
  appIdMasked: string;
  secretConfigured: boolean;
  domain: "feishu" | "lark";
  botOpenIdMasked?: string;
  botName?: string;
  adminCount: number;
  admins: PublicFeishuIdentity[];
  allowedUserCount: number;
  allowedUsers: PublicFeishuIdentity[];
  allowedChatCount: number;
  allowedChats: PublicFeishuIdentity[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredString(
  value: unknown,
  errorCode: string,
  maxChars = 512,
): string {
  if (typeof value !== "string") {
    throw new Error(errorCode);
  }
  const normalized = value.trim();
  if (normalized.length === 0 || [...normalized].length > maxChars) {
    throw new Error(errorCode);
  }
  return normalized;
}

function optionalString(
  value: unknown,
  errorCode: string,
  maxChars = 512,
): string | undefined {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  return requiredString(value, errorCode, maxChars);
}

function parseIdentityList(
  value: unknown,
  fallback: string[],
  limit: number,
  limitErrorCode: string,
): string[] {
  if (value === undefined) {
    return [...fallback];
  }
  if (!Array.isArray(value)) {
    throw new Error("feishu_allowlist_invalid");
  }
  const result: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const id = requiredString(entry, "feishu_allowlist_invalid");
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    result.push(id);
    if (result.length > limit) {
      throw new Error(limitErrorCode);
    }
  }
  return result;
}

function parseAdmins(
  value: unknown,
  fallback: FeishuChannelAdmin[],
): FeishuChannelAdmin[] {
  if (value === undefined) {
    return fallback.map((entry) => ({ ...entry }));
  }
  if (!Array.isArray(value)) {
    throw new Error("feishu_admins_invalid");
  }
  const result: FeishuChannelAdmin[] = [];
  const seenOpenIds = new Set<string>();
  for (const entry of value) {
    if (!isRecord(entry)) {
      throw new Error("feishu_admins_invalid");
    }
    const openId = requiredString(entry.openId, "feishu_admins_invalid");
    const chatId = requiredString(entry.chatId, "feishu_admins_invalid");
    if (seenOpenIds.has(openId)) {
      continue;
    }
    seenOpenIds.add(openId);
    const displayName = optionalString(
      entry.displayName,
      "feishu_admins_invalid",
      128,
    );
    result.push({
      openId,
      chatId,
      ...(displayName ? { displayName } : {}),
    });
    if (result.length > MAX_FEISHU_ADMINS) {
      throw new Error("feishu_admin_limit_reached");
    }
  }
  return result;
}

export function parseFeishuChannelConfig(
  value: unknown,
  previous?: FeishuChannelConfig,
): FeishuChannelConfig {
  if (!isRecord(value)) {
    throw new Error("feishu_config_invalid");
  }
  const appId = value.appId === undefined && previous
    ? previous.appId
    : requiredString(value.appId, "feishu_app_id_required", 256);
  const appSecret = value.appSecret === undefined && previous
    ? previous.appSecret
    : requiredString(value.appSecret, "feishu_app_secret_required", 512);
  const domainValue = value.domain ?? previous?.domain ?? "feishu";
  if (domainValue !== "feishu" && domainValue !== "lark") {
    throw new Error("feishu_domain_invalid");
  }
  const botOpenId = value.botOpenId === undefined
    ? previous?.botOpenId
    : optionalString(value.botOpenId, "feishu_bot_identity_invalid");
  const botName = value.botName === undefined
    ? previous?.botName
    : optionalString(value.botName, "feishu_bot_identity_invalid", 128);
  return {
    appId,
    appSecret,
    domain: domainValue,
    ...(botOpenId ? { botOpenId } : {}),
    ...(botName ? { botName } : {}),
    admins: parseAdmins(value.admins, previous?.admins ?? []),
    allowedUserOpenIds: parseIdentityList(
      value.allowedUserOpenIds,
      previous?.allowedUserOpenIds ?? [],
      MAX_FEISHU_ALLOWED_USERS,
      "feishu_user_allowlist_limit_reached",
    ),
    allowedChatIds: parseIdentityList(
      value.allowedChatIds,
      previous?.allowedChatIds ?? [],
      MAX_FEISHU_ALLOWED_CHATS,
      "feishu_chat_allowlist_limit_reached",
    ),
  };
}

function maskIdentifier(value: string): string {
  if (value.length <= 6) {
    return `${value.slice(0, 1)}***${value.slice(-1)}`;
  }
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
}

export function feishuIdentityKey(kind: string, id: string): string {
  return createHash("sha256")
    .update(`${kind}:${id}`)
    .digest("hex")
    .slice(0, 16);
}

function publicIdentity(
  kind: string,
  id: string,
  displayName?: string,
): PublicFeishuIdentity {
  return {
    key: feishuIdentityKey(kind, id),
    idMasked: maskIdentifier(id),
    ...(displayName ? { displayName } : {}),
  };
}

export function publicFeishuChannelConfig(
  config: FeishuChannelConfig,
): PublicFeishuChannelConfig {
  return {
    appIdMasked: maskIdentifier(config.appId),
    secretConfigured: config.appSecret.length > 0,
    domain: config.domain,
    ...(config.botOpenId
      ? { botOpenIdMasked: maskIdentifier(config.botOpenId) }
      : {}),
    ...(config.botName ? { botName: config.botName } : {}),
    adminCount: config.admins.length,
    admins: config.admins.map((admin) => publicIdentity(
      "admin",
      admin.openId,
      admin.displayName,
    )),
    allowedUserCount: config.allowedUserOpenIds.length,
    allowedUsers: config.allowedUserOpenIds.map((id) => publicIdentity("user", id)),
    allowedChatCount: config.allowedChatIds.length,
    allowedChats: config.allowedChatIds.map((id) => publicIdentity("chat", id)),
  };
}

export function assertUniqueFeishuAppId(
  channels: NotificationChannel[],
  appId: string,
  ignoredChannelId?: string,
): void {
  const duplicate = channels.some((channel) =>
    channel.id !== ignoredChannelId
    && channel.type === "feishu"
    && channel.enabled
    && channel.feishu?.appId === appId
  );
  if (duplicate) {
    throw new Error("feishu_app_already_exists");
  }
}
