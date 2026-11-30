import type { IlinkClientLike } from "./ilink-notification-channel.js";
import { credentialsOf, sameIlinkIdentity, ilinkErrorCode } from "./ilink-channel-state.js";
import { ScheduleStore } from "./schedule-store.js";

export interface IlinkManagedWorkerOptions {
  now?: () => Date;
  setTimer?: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  clearTimer?: (timer: NodeJS.Timeout) => void;
  onInboundMessage?: () => void;
}

export class IlinkManagedWorker {
  private readonly now: () => Date;
  private readonly setTimer: (callback: () => void, delayMs: number) => NodeJS.Timeout;
  private readonly clearTimer: (timer: NodeJS.Timeout) => void;
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly polling = new Map<string, AbortController>();
  private started = false;

  constructor(private readonly store: ScheduleStore, private readonly client: IlinkClientLike,
    options: IlinkManagedWorkerOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.setTimer = options.setTimer ?? ((callback, delay) => setTimeout(callback, delay));
    this.clearTimer = options.clearTimer ?? clearTimeout;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const channel of this.store.listChannels()) {
      if (channel.type === "ilink" && channel.enabled) this.schedule(channel.id, 0);
    }
  }

  stop(): void {
    this.started = false;
    for (const id of new Set([...this.timers.keys(), ...this.polling.keys()])) this.remove(id);
  }

  remove(channelId: string): void {
    const timer = this.timers.get(channelId);
    if (timer) this.clearTimer(timer);
    this.timers.delete(channelId);
    this.polling.get(channelId)?.abort();
    this.polling.delete(channelId);
  }

  refresh(channelId: string): void {
    this.remove(channelId);
    if (this.started) this.schedule(channelId, 0);
  }

  async pollOnce(channelId: string): Promise<void> {
    if (this.polling.has(channelId)) return;
    const channel = this.store.getChannel(channelId);
    if (!channel || channel.type !== "ilink" || !channel.enabled) return;
    const controller = new AbortController();
    this.polling.set(channelId, controller);
    const currentChannel = () => {
      const current = this.store.getChannel(channelId);
      return !controller.signal.aborted && current?.enabled && sameIlinkIdentity(current, channel) ? current : undefined;
    };
    try {
      const credentials = credentialsOf(channel);
      if (!credentials) throw new Error("ilink_credentials_missing");
      const result = await this.client.getUpdates(credentials, channel.syncCursor, controller.signal);
      const current = currentChannel();
      if (!current || result.timedOut) return;
      const updatedAt = this.now().toISOString();
      // 用当前记录合并，避免旧轮询覆盖停用、重绑、名称和投递错误。
      const recipientId = current.recipientId;
      const contextToken = recipientId ? result.contextTokens[recipientId] : undefined;
      this.store.saveChannel({ ...current, status: "connected", syncCursor: result.syncCursor,
        contextTokens: contextToken && recipientId ? { [recipientId]: contextToken } : current.contextTokens,
        lastConnectedAt: updatedAt, lastErrorCode: undefined, updatedAt });
    } catch (error) {
      const current = currentChannel();
      if (!current) return;
      const errorCode = ilinkErrorCode(error);
      this.store.saveChannel({ ...current, status: errorCode === "ilink_session_expired" ? "offline" : "error",
        lastErrorCode: errorCode, updatedAt: this.now().toISOString() });
      throw error;
    } finally {
      if (this.polling.get(channelId) === controller) this.polling.delete(channelId);
    }
  }

  private schedule(channelId: string, delayMs: number): void {
    const current = this.store.getChannel(channelId);
    if (!current?.enabled || current.type !== "ilink") return;
    const existing = this.timers.get(channelId);
    if (existing) this.clearTimer(existing);
    const next = (delay: number) => {
      if (this.started && !this.timers.has(channelId) && !this.polling.has(channelId)) this.schedule(channelId, delay);
    };
    this.timers.set(channelId, this.setTimer(() => {
      this.timers.delete(channelId);
      void this.pollOnce(channelId).then(() => next(1_000)).catch(() => next(30_000));
    }, delayMs));
  }
}
