import assert from "node:assert/strict";
import test from "node:test";
import { ScheduleConfigurationService } from "./schedule-configuration.js";
import { parseScheduleInput } from "./schedule.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { RemoteSession } from "./session.js";
import type { NotificationChannel } from "./notification.js";

function setup() {
  const catalog = { providers: [
    { provider: "codex", providerConfigId: "a", label: "服务 A", enabled: true, defaultModel: "a1", models: [{ id: "a1" }, { id: "a2" }] },
    { provider: "codex", providerConfigId: "b", label: "服务 B", enabled: true, defaultModel: "b1", models: [{ id: "b1" }] },
    { provider: "claude-code", providerConfigId: "c", label: "Claude", enabled: true, models: [] },
  ] } as RuntimeModelCatalog;
  const channels = [{ id: "wx", name: "微信", type: "ilink", enabled: true, status: "connected", recipientId: "private-recipient", token: "secret" }] as unknown as NotificationChannel[];
  const source = { id: "source", providerConfigId: "a", modelOverride: "a2", canResume: true } as RemoteSession;
  const service = new ScheduleConfigurationService({ catalog: async () => catalog, channels: () => channels, session: (id) => id === source.id ? source : undefined });
  const input = parseScheduleInput({ name: "任务", executionMode: "assistant", trigger: { type: "cron", expression: "0 8 * * *" }, prompt: "整理新闻" });
  return { service, input, source, catalog, channels };
}

test("草稿带入当前具体 Provider/模型，后续切换独立固定", async () => {
  const { service, input, source } = setup();
  const prepared = await service.prepare(input, { sourceSessionId: source.id });
  assert.equal(prepared.providerConfigId, "a");
  assert.equal(prepared.model, "a2");
  assert.equal(prepared.notificationMode, "none");
  const changed = await service.prepare({ ...prepared, providerConfigId: "b", model: undefined }, { existing: prepared, sourceSessionId: source.id });
  assert.equal(changed.providerConfigId, "b");
  assert.equal(changed.model, "b1");
  await assert.rejects(service.prepare({ ...prepared, providerConfigId: "b" }), /schedule_model_unavailable/);
});

test("启动验证不补默认 Provider，失效模型和渠道明确拒绝", async () => {
  const { service, input, catalog, channels } = setup();
  await assert.rejects(service.validate(input), /schedule_provider_required/);
  const bound = await service.prepare({ ...input, providerConfigId: "a", notificationChannelIds: ["wx"] });
  assert.deepEqual(bound.notificationChannels, [{ id: "wx", name: "微信", type: "ilink" }]);
  catalog.providers[0]!.enabled = false;
  await assert.rejects(service.validate(bound), /schedule_provider_unavailable/);
  catalog.providers[0]!.enabled = true;
  channels[0]!.enabled = false;
  await assert.rejects(service.validate(bound), /schedule_notification_channel_unavailable/);
});

test("公开目录不泄露通知凭据，Heartbeat 继承目标配置", async () => {
  const { service, input, source } = setup();
  const options = await service.options();
  assert.equal(options.providers.length, 2);
  assert.doesNotMatch(JSON.stringify(options), /private-recipient|secret/);
  const heartbeat = await service.prepare({ ...input, executionMode: "heartbeat", targetSessionId: source.id });
  assert.equal(heartbeat.providerConfigId, "a");
  assert.equal(heartbeat.model, "a2");
  await assert.rejects(service.prepare({ ...heartbeat, providerConfigId: "b" }), /schedule_heartbeat_provider_fixed/);
});

test("通知去向与选择一致，不接受空渠道推送或隐藏选择", async () => {
  const { service, input } = setup();
  await assert.rejects(service.prepare({ ...input, providerConfigId: "a", notificationMode: "channels" }), /schedule_notification_channel_required/);
  await assert.rejects(service.prepare({ ...input, providerConfigId: "a", notificationMode: "none", notificationChannelIds: ["wx"] }), /schedule_notification_mode_conflict/);
});

test("渠道临时断线不阻止执行，已停用渠道仍拒绝", async () => {
  const { service, input, channels } = setup();
  const bound = await service.prepare({ ...input, providerConfigId: "a", notificationChannelIds: ["wx"] });
  channels[0]!.status = "offline";
  await assert.rejects(service.validate(bound), /schedule_notification_channel_unavailable/);
  assert.equal((await service.prepare(bound, { strict: true, execution: true })).model, "a1");
  channels[0]!.enabled = false;
  await assert.rejects(service.prepare(bound, { strict: true, execution: true }), /schedule_notification_channel_unavailable/);
});

test("Heartbeat 在目标切换后重新继承，普通任务不随来源默认项变化", async () => {
  const { service, input, source } = setup();
  const heartbeat = await service.prepare({ ...input, executionMode: "heartbeat", targetSessionId: source.id });
  const bound = await service.prepare(input, { sourceSessionId: source.id });
  source.providerConfigId = "b";
  source.modelOverride = "b1";
  assert.equal((await service.prepare(heartbeat, { existing: heartbeat })).providerConfigId, "b");
  assert.equal((await service.prepare(heartbeat, { strict: true })).model, "b1");
  assert.equal((await service.prepare(bound, { sourceSessionId: source.id, existing: bound })).model, "a2");
});
