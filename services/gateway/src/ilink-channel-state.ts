import type { NotificationChannel } from "./notification.js";
import type { IlinkCredentials } from "./ilink-client.js";

export function credentialsOf(channel: NotificationChannel): IlinkCredentials | undefined {
  const accountId = channel.accountId?.trim();
  const token = channel.token?.trim();
  const baseUrl = channel.baseUrl?.trim();
  return accountId && token && baseUrl ? { accountId, token, baseUrl } : undefined;
}

export function ilinkNeedsUserMessage(channel: NotificationChannel): boolean {
  const recipientId = channel.recipientId?.trim();
  // 只检查当前接收人，其他账号的上下文不能表示当前渠道已经可以发送。
  return channel.type === "ilink" && Boolean(credentialsOf(channel) && recipientId)
    && !channel.contextTokens?.[recipientId!]?.trim();
}

export function sameIlinkIdentity(current: NotificationChannel, previous: NotificationChannel): boolean {
  return current.type === "ilink" && current.accountId === previous.accountId
    && current.token === previous.token && current.baseUrl === previous.baseUrl
    && current.recipientId === previous.recipientId;
}

export function ilinkErrorCode(error: unknown): string {
  if (!(error instanceof Error)) return "ilink_send_failed";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "ilink_request_timeout";
  // 网络库异常可能夹带 URL/凭据，只向日志和客户端传递受控错误码。
  return /^ilink_[a-z_]+(?::ilink\/bot\/[a-z_]+:\d{3})?$/.test(error.message)
    ? error.message : "ilink_network_error";
}
