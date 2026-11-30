import type { NotificationChannel } from "./notification.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { RemoteSession } from "./session.js";
import type { ScheduleInput } from "./schedule.js";

export interface ScheduleConfigurationOptions {
  catalog: () => Promise<RuntimeModelCatalog>;
  channels: () => NotificationChannel[];
  session: (id: string) => RemoteSession | undefined;
}

/** 固定任务配置，所有入口共享校验，绝不在执行时回退到另一 Provider。 */
export class ScheduleConfigurationService {
  constructor(private readonly dependencies: ScheduleConfigurationOptions) {}

  async options() {
    const catalog = await this.dependencies.catalog();
    return {
      // 现有定时执行权限与 Skill 契约仅支持 Codex 系列运行时。
      providers: catalog.providers.filter((item) => item.enabled !== false && item.provider === "codex" && item.providerConfigId).slice(0, 65),
      channels: this.dependencies.channels().slice(0, 50).map((channel) => ({
        id: channel.id, name: channel.name, type: channel.type, enabled: channel.enabled,
        status: channel.status, recipientConfigured: Boolean(channel.recipientId?.trim()),
      })),
    };
  }

  async prepare(input: ScheduleInput, context: { sourceSessionId?: string; existing?: ScheduleInput; strict?: boolean; execution?: boolean } = {}): Promise<ScheduleInput> {
    const options = await this.options();
    const heartbeat = input.executionMode === "heartbeat";
    const source = this.dependencies.session(heartbeat ? input.targetSessionId ?? "" : context.sourceSessionId ?? "");
    if (heartbeat && (!source || source.canResume === false)) throw new Error("schedule_target_session_not_resumable");
    if (heartbeat && !context.strict && input.providerConfigId && input.providerConfigId !== source?.providerConfigId
      && input.providerConfigId !== context.existing?.providerConfigId) {
      throw new Error("schedule_heartbeat_provider_fixed");
    }
    const providerId = heartbeat ? source?.providerConfigId : input.providerConfigId
      ?? (context.strict ? undefined : context.existing?.providerConfigId ?? source?.providerConfigId);
    if (!providerId) throw new Error("schedule_provider_required");
    const provider = options.providers.find((item) => item.providerConfigId === providerId);
    if (!provider) throw new Error("schedule_provider_unavailable");
    const inheritedModel = source?.providerConfigId === providerId ? source.modelOverride || source.modelLabel : undefined;
    const model = heartbeat ? inheritedModel || provider.defaultModel : input.model
      || (context.strict ? undefined : context.existing?.providerConfigId === providerId ? context.existing.model : undefined)
      || (context.strict ? undefined : inheritedModel || provider.defaultModel);
    if (!model) throw new Error("schedule_model_required");
    const modelOption = provider.models.find((item) => item.id === model);
    if (!modelOption) throw new Error("schedule_model_unavailable");
    if (!heartbeat && input.reasoningEffort && !modelOption.supportedReasoningEfforts?.includes(input.reasoningEffort)) {
      throw new Error("schedule_reasoning_effort_unsupported");
    }
    if (!heartbeat && input.serviceTier && !modelOption.supportedServiceTiers?.includes(input.serviceTier)) {
      throw new Error("schedule_service_tier_unsupported");
    }
    const notificationMode = input.notificationMode ?? (input.notificationChannelIds.length ? "channels" : "none");
    if (notificationMode === "channels" && !input.notificationChannelIds.length) throw new Error("schedule_notification_channel_required");
    if (notificationMode === "none" && input.notificationChannelIds.length) throw new Error("schedule_notification_mode_conflict");
    const notificationChannels = input.notificationChannelIds.map((id) => {
      const channel = options.channels.find((item) => item.id === id);
      // 保存时要求渠道就绪；执行时临时断线交给 outbox 重试，不阻止生成结果。
      if (!channel || !channel.enabled || !channel.recipientConfigured || (!context.execution && channel.status !== "connected")) {
        throw new Error("schedule_notification_channel_unavailable");
      }
      return { id, name: channel.name, type: channel.type };
    });
    return { ...input, providerConfigId: providerId, providerDisplayName: provider.label, model,
      ...(heartbeat ? { reasoningEffort: undefined, serviceTier: undefined } : {}),
      notificationMode, notificationChannels };
  }

  async validate(input: ScheduleInput): Promise<void> {
    await this.prepare(input, { strict: true });
  }
}
