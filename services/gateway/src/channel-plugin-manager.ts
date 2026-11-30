import type {
  ChannelPluginRequestInput,
  FeishuApprovalCardPayload,
  FeishuApprovalCardUpdatePayload,
  PluginResponseMessage,
  PluginToGatewayEventMessage,
} from "./channel-plugin-ipc.js";
import type {
  InstalledChannelPlugin,
} from "./channel-plugin-installer.js";
import {
  OFFICIAL_CHANNEL_PLUGINS,
  type OfficialChannelPluginId,
} from "./channel-plugin-protocol.js";
import type { InstalledChannelPluginState } from "./channel-plugin-state.js";
import type {
  ChannelPluginWorkerSnapshot,
} from "./channel-plugin-worker.js";
import type { NotificationChannel } from "./notification.js";

export interface ChannelPluginInstallerLike {
  install(
    pluginId: OfficialChannelPluginId,
    version: string,
  ): Promise<InstalledChannelPlugin>;
  uninstall(pluginId: OfficialChannelPluginId): Promise<void>;
}

export interface ChannelPluginWorkerLike {
  start(): Promise<void>;
  stop(): Promise<void>;
  request(input: ChannelPluginRequestInput): Promise<PluginResponseMessage>;
  snapshot(): ChannelPluginWorkerSnapshot;
}

export interface ChannelPluginManagerOptions {
  installer: ChannelPluginInstallerLike;
  initialStates: InstalledChannelPluginState[];
  saveStates: (states: InstalledChannelPluginState[]) => void;
  inspectInstalled: (
    pluginId: OfficialChannelPluginId,
    version: string,
  ) => InstalledChannelPlugin;
  createWorker: (
    entryPath: string,
    onEvent: (event: PluginToGatewayEventMessage) => void,
  ) => ChannelPluginWorkerLike;
  listChannels: () => NotificationChannel[];
  getChannel: (channelId: string) => NotificationChannel | undefined;
  saveChannel: (channel: NotificationChannel) => NotificationChannel;
  onEvent?: (event: PluginToGatewayEventMessage) => void;
  now?: () => Date;
}

export interface PublicChannelPluginStatus {
  id: OfficialChannelPluginId;
  name: string;
  packageName: string;
  recommendedVersion: string;
  installed: boolean;
  installedVersion?: string;
  enabled: boolean;
  workerStatus: ChannelPluginWorkerSnapshot["status"];
  lastErrorCode?: string;
}

export class ChannelPluginManager {
  private readonly states = new Map<
    OfficialChannelPluginId,
    InstalledChannelPluginState
  >();
  private readonly workers = new Map<
    OfficialChannelPluginId,
    ChannelPluginWorkerLike
  >();
  private readonly runtimeErrors = new Map<OfficialChannelPluginId, string>();
  private readonly now: () => Date;
  private lifecycleOperation = false;

  constructor(private readonly options: ChannelPluginManagerOptions) {
    for (const state of options.initialStates) {
      this.states.set(state.id, state);
    }
    this.now = options.now ?? (() => new Date());
  }

  listStatuses(): PublicChannelPluginStatus[] {
    return (Object.keys(OFFICIAL_CHANNEL_PLUGINS) as OfficialChannelPluginId[])
      .map((pluginId) => this.status(pluginId));
  }

  status(pluginId: OfficialChannelPluginId): PublicChannelPluginStatus {
    const definition = OFFICIAL_CHANNEL_PLUGINS[pluginId];
    const state = this.states.get(pluginId);
    return {
      id: pluginId,
      name: definition.name,
      packageName: definition.packageName,
      recommendedVersion: definition.recommendedVersion,
      installed: Boolean(state),
      ...(state ? { installedVersion: state.version } : {}),
      enabled: state?.enabled === true,
      workerStatus: this.workers.get(pluginId)?.snapshot().status ?? "stopped",
      ...(this.runtimeErrors.get(pluginId)
        ? { lastErrorCode: this.runtimeErrors.get(pluginId) }
        : {}),
    };
  }

  isInstalled(pluginId: OfficialChannelPluginId): boolean {
    return this.states.has(pluginId);
  }

  async startInstalled(): Promise<void> {
    for (const state of this.states.values()) {
      if (!state.enabled) continue;
      try {
        const installed = this.options.inspectInstalled(state.id, state.version);
        await this.replaceWorker(installed);
      } catch (error) {
        this.runtimeErrors.set(state.id, this.errorCode(error));
      }
    }
  }

  async install(
    pluginId: OfficialChannelPluginId,
    version: string = OFFICIAL_CHANNEL_PLUGINS[pluginId].recommendedVersion,
  ): Promise<PublicChannelPluginStatus> {
    return await this.withLifecycle(async () => {
      const previous = this.states.get(pluginId);
      const installed = await this.options.installer.install(pluginId, version);
      const now = this.now().toISOString();
      const state: InstalledChannelPluginState = {
        ...installed.state,
        enabled: true,
        installedAt: previous?.installedAt ?? installed.state.installedAt,
        updatedAt: now,
      };
      this.states.set(pluginId, state);
      this.persistStates();
      await this.replaceWorker({ ...installed, state });
      return this.status(pluginId);
    });
  }

  async enable(pluginId: OfficialChannelPluginId): Promise<PublicChannelPluginStatus> {
    return await this.withLifecycle(async () => {
      const state = this.requireState(pluginId);
      const updated = { ...state, enabled: true, updatedAt: this.now().toISOString() };
      this.states.set(pluginId, updated);
      this.persistStates();
      await this.replaceWorker(
        this.options.inspectInstalled(pluginId, updated.version),
      );
      return this.status(pluginId);
    });
  }

  async disable(pluginId: OfficialChannelPluginId): Promise<PublicChannelPluginStatus> {
    return await this.withLifecycle(async () => {
      const state = this.requireState(pluginId);
      await this.stopWorker(pluginId);
      this.states.set(pluginId, {
        ...state,
        enabled: false,
        updatedAt: this.now().toISOString(),
      });
      this.persistStates();
      for (const channel of this.feishuChannels()) {
        this.options.saveChannel({
          ...channel,
          status: channel.enabled ? "offline" : "disabled",
          updatedAt: this.now().toISOString(),
        });
      }
      return this.status(pluginId);
    });
  }

  async uninstall(pluginId: OfficialChannelPluginId): Promise<void> {
    await this.withLifecycle(async () => {
      this.requireState(pluginId);
      if (pluginId === "feishu" && this.feishuChannels().length > 0) {
        throw new Error("feishu_channels_exist");
      }
      await this.stopWorker(pluginId);
      await this.options.installer.uninstall(pluginId);
      this.states.delete(pluginId);
      this.runtimeErrors.delete(pluginId);
      this.persistStates();
    });
  }

  async stop(): Promise<void> {
    await Promise.all(
      [...this.workers.keys()].map((pluginId) => this.stopWorker(pluginId)),
    );
  }

  async refreshChannel(channelId: string): Promise<void> {
    const channel = this.options.getChannel(channelId);
    if (!channel || channel.type !== "feishu" || !channel.feishu) {
      return;
    }
    if (!channel.enabled) {
      await this.removeChannel(channelId);
      return;
    }
    try {
      const response = await this.request("feishu", {
        type: "connect-channel",
        channel: {
          channelId,
          appId: channel.feishu.appId,
          appSecret: channel.feishu.appSecret,
          domain: channel.feishu.domain,
        },
      });
      if (!response.success) {
        throw new Error(response.errorCode ?? "feishu_connect_failed");
      }
      this.options.saveChannel({
        ...channel,
        status: "connected",
        feishu: {
          ...channel.feishu,
          ...(response.botOpenId ? { botOpenId: response.botOpenId } : {}),
          ...(response.botName ? { botName: response.botName } : {}),
        },
        lastConnectedAt: this.now().toISOString(),
        lastErrorCode: undefined,
        updatedAt: this.now().toISOString(),
      });
    } catch (error) {
      this.options.saveChannel({
        ...channel,
        status: this.isInstalled("feishu") ? "error" : "offline",
        lastErrorCode: this.errorCode(error),
        updatedAt: this.now().toISOString(),
      });
    }
  }

  async removeChannel(channelId: string): Promise<void> {
    const worker = this.workers.get("feishu");
    if (!worker || worker.snapshot().status !== "ready") return;
    await worker.request({ type: "disconnect-channel", channelId })
      .catch(() => undefined);
  }

  async sendMessage(
    channelId: string,
    chatId: string,
    text: string,
  ): Promise<PluginResponseMessage> {
    return await this.request("feishu", {
      type: "send-message",
      channelId,
      chatId,
      text,
    });
  }

  async sendNotification(
    channelId: string,
    chatId: string,
    title: string,
    summary: string,
  ): Promise<PluginResponseMessage> {
    return await this.request("feishu", {
      type: "send-notification",
      channelId,
      chatId,
      title,
      summary,
    });
  }

  async sendApprovalCard(
    payload: FeishuApprovalCardPayload,
  ): Promise<string> {
    const response = await this.request("feishu", {
      type: "send-approval-card",
      payload,
    });
    if (!response.success || !response.messageId) {
      throw new Error(response.errorCode ?? "feishu_approval_send_failed");
    }
    return response.messageId;
  }

  async updateApprovalCard(
    payload: FeishuApprovalCardUpdatePayload,
  ): Promise<void> {
    const response = await this.request("feishu", {
      type: "update-approval-card",
      payload,
    });
    if (!response.success) {
      throw new Error(response.errorCode ?? "feishu_approval_update_failed");
    }
  }

  private async replaceWorker(installed: InstalledChannelPlugin): Promise<void> {
    await this.stopWorker(installed.state.id);
    const worker = this.options.createWorker(
      installed.manifest.entryPath,
      (event) => this.handleEvent(event),
    );
    this.workers.set(installed.state.id, worker);
    try {
      await worker.start();
      this.runtimeErrors.delete(installed.state.id);
      if (installed.state.id === "feishu") {
        await Promise.all(
          this.feishuChannels()
            .filter((channel) => channel.enabled)
            .map((channel) => this.refreshChannel(channel.id)),
        );
      }
    } catch (error) {
      this.runtimeErrors.set(installed.state.id, this.errorCode(error));
      this.workers.delete(installed.state.id);
      await worker.stop().catch(() => undefined);
      throw error;
    }
  }

  private async stopWorker(pluginId: OfficialChannelPluginId): Promise<void> {
    const worker = this.workers.get(pluginId);
    if (!worker) return;
    this.workers.delete(pluginId);
    await worker.stop().catch(() => undefined);
  }

  private async request(
    pluginId: OfficialChannelPluginId,
    input: ChannelPluginRequestInput,
  ): Promise<PluginResponseMessage> {
    const state = this.states.get(pluginId);
    if (!state) throw new Error("feishu_plugin_not_installed");
    if (!state.enabled) throw new Error("feishu_plugin_disabled");
    const worker = this.workers.get(pluginId);
    if (!worker || worker.snapshot().status !== "ready") {
      throw new Error("feishu_plugin_not_ready");
    }
    return await worker.request(input);
  }

  private handleEvent(event: PluginToGatewayEventMessage): void {
    if (event.type === "status") {
      const channel = this.options.getChannel(event.channelId);
      if (channel?.type === "feishu") {
        this.options.saveChannel({
          ...channel,
          status: event.status === "reconnecting"
            ? "offline"
            : event.status === "connecting"
            ? "pending"
            : event.status,
          lastErrorCode: event.errorCode,
          ...(event.status === "connected"
            ? { lastConnectedAt: this.now().toISOString() }
            : {}),
          updatedAt: this.now().toISOString(),
        });
      }
    }
    try {
      this.options.onEvent?.(event);
    } catch {
      // 业务事件处理失败不能反向影响插件 worker。
    }
  }

  private feishuChannels(): NotificationChannel[] {
    return this.options.listChannels().filter(
      (channel) => channel.type === "feishu",
    );
  }

  private requireState(
    pluginId: OfficialChannelPluginId,
  ): InstalledChannelPluginState {
    const state = this.states.get(pluginId);
    if (!state) throw new Error("channel_plugin_not_installed");
    return state;
  }

  private persistStates(): void {
    this.options.saveStates([...this.states.values()]);
  }

  private async withLifecycle<T>(operation: () => Promise<T>): Promise<T> {
    if (this.lifecycleOperation) {
      throw new Error("channel_plugin_operation_in_progress");
    }
    this.lifecycleOperation = true;
    try {
      return await operation();
    } finally {
      this.lifecycleOperation = false;
    }
  }

  private errorCode(error: unknown): string {
    return error instanceof Error && error.message.trim()
      ? error.message.trim().slice(0, 256)
      : "channel_plugin_operation_failed";
  }
}
