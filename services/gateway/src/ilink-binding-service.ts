import type { IlinkCredentials, IlinkQrCode, IlinkQrStatus } from "./ilink-client.js";
import type { NotificationChannel } from "./notification.js";
import { publicNotificationChannel } from "./notification-channel-public.js";
import { sameIlinkIdentity } from "./ilink-channel-state.js";
import type { ScheduleStore } from "./schedule-store.js";

export interface IlinkBindingClient {
  createQrCode(botType?: string): Promise<IlinkQrCode>;
  getQrStatus(qrCode: string, baseUrl: string): Promise<IlinkQrStatus>;
}
interface Binding {
  id: string;
  qrCode: string;
  baseUrl: string;
  expiresAt: number;
  target?: NotificationChannel;
  polling?: Promise<Record<string, unknown>>;
}

/** 票据只在内存中保留五分钟；确认时再核对取消、过期与原渠道身份。 */
export class IlinkBindingService {
  private readonly bindings = new Map<string, Binding>();
  constructor(private readonly options: {
    store: ScheduleStore;
    client: () => IlinkBindingClient;
    now: () => Date;
    createId: (prefix: "binding" | "channel") => string;
    renderQr: (content: string) => Promise<string>;
    refresh?: (id: string) => void;
  }) {}

  async create(channelId?: string) {
    const target = channelId ? this.options.store.getChannel(channelId) : undefined;
    if (channelId && !target) throw new Error("notification_channel_not_found");
    if (target && target.type !== "ilink") throw new Error("ilink_channel_required");
    for (const [id, binding] of this.bindings) {
      if (binding.expiresAt <= this.options.now().getTime() || (target && binding.target?.id === target.id)) this.cancel(id);
    }
    const qr = await this.options.client().createQrCode();
    const qrSvg = await this.options.renderQr(qr.scanContent).catch(() => undefined);
    const binding: Binding = { id: this.options.createId("binding"), qrCode: qr.qrCode, baseUrl: qr.baseUrl,
      expiresAt: this.options.now().getTime() + 300_000, target };
    this.bindings.set(binding.id, binding);
    while (this.bindings.size > 20) this.cancel(this.bindings.keys().next().value!);
    return { ok: true, bindingId: binding.id, scanContent: qr.scanContent,
      ...(qrSvg ? { qrSvg } : {}), expiresAt: new Date(binding.expiresAt).toISOString() };
  }

  cancel(id: string): void { this.bindings.delete(id); }

  poll(id: string): Promise<Record<string, unknown>> {
    const binding = this.bindings.get(id);
    if (!binding) return Promise.reject(new Error("ilink_binding_not_found"));
    if (binding.polling) return binding.polling;
    const pending = this.pollOnce(binding).finally(() => { if (binding.polling === pending) binding.polling = undefined; });
    binding.polling = pending;
    return pending;
  }

  private assertCurrent(binding: Binding): void {
    if (this.bindings.get(binding.id) !== binding) throw new Error("ilink_binding_cancelled");
    if (binding.expiresAt <= this.options.now().getTime()) {
      this.cancel(binding.id);
      throw new Error("ilink_binding_expired");
    }
  }

  private async pollOnce(binding: Binding): Promise<Record<string, unknown>> {
    this.assertCurrent(binding);
    const status = await this.options.client().getQrStatus(binding.qrCode, binding.baseUrl);
    this.assertCurrent(binding);
    if (status.status === "scaned_but_redirect" && status.redirectBaseUrl) binding.baseUrl = status.redirectBaseUrl;
    if (status.status !== "confirmed") {
      if (status.status === "expired") this.cancel(binding.id);
      return { ok: true, status: status.status };
    }
    const credentials = status.credentials;
    if (!credentials?.userId) throw new Error("ilink_recipient_missing");
    const channel = this.saveChannel(credentials, binding.target);
    this.cancel(binding.id);
    this.options.refresh?.(channel.id);
    return { ok: true, status: "confirmed", channel: publicNotificationChannel(channel) };
  }

  private saveChannel(credentials: IlinkCredentials, target?: NotificationChannel): NotificationChannel {
    let existing: NotificationChannel | undefined;
    if (target) {
      existing = this.options.store.getChannel(target.id);
      if (!existing || !sameIlinkIdentity(existing, target)) throw new Error("ilink_channel_changed");
      // 保护实际接收微信用户；重新登录允许更新机器人标识和凭据。
      if (credentials.userId !== target.recipientId) {
        throw new Error("ilink_binding_account_mismatch");
      }
    } else {
      existing = this.options.store.listChannels().find((channel) => channel.type === "ilink"
        && channel.accountId === credentials.accountId && channel.recipientId === credentials.userId);
    }
    const now = this.options.now().toISOString();
    return this.options.store.saveChannel({ id: existing?.id ?? this.options.createId("channel"), type: "ilink",
      name: existing?.name ?? "微信通知", enabled: existing?.enabled ?? true,
      status: existing?.enabled === false ? "disabled" : "connected", recipientId: credentials.userId,
      accountId: credentials.accountId, baseUrl: credentials.baseUrl, token: credentials.token,
      lastConnectedAt: now, createdAt: existing?.createdAt ?? now, updatedAt: now });
  }
}
