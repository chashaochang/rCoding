import assert from "node:assert/strict";
import test from "node:test";
import { ScheduleStore } from "./schedule-store.js";
import { ScheduleDraftService } from "./schedule-draft-service.js";
import { ScheduleRouteService } from "./schedule-route.js";
import { ScheduleToolTokenRegistry } from "./schedule-tool-policy.js";
import { NotificationChannelRegistry } from "./notification-channel.js";
import { ScheduleConfigurationService } from "./schedule-configuration.js";
import type { RuntimeModelCatalog } from "./runtime-models.js";
import type { RemoteSession } from "./session.js";

const input = { name: "简报", executionMode: "assistant", trigger: { type: "cron", expression: "0 8 * * *" }, prompt: "新闻", providerConfigId: "a", model: "a1", notificationChannelIds: [] };
test("配置草稿轮换令牌，旧卡失效，确认后可用当前任务版本生成修改草稿", async () => {
  const store = new ScheduleStore();
  const drafts = new ScheduleDraftService(store, { secret: "test" });
  const catalog = { providers: [
    { provider: "codex", providerConfigId: "a", label: "服务 A", enabled: true, defaultModel: "a1", models: [{ id: "a1" }] },
    { provider: "codex", providerConfigId: "b", label: "服务 B", enabled: true, defaultModel: "b1", models: [{ id: "b1" }] },
  ] } as RuntimeModelCatalog;
  const configuration = new ScheduleConfigurationService({ catalog: async () => catalog, channels: () => [], session: () => undefined });
  const route = new ScheduleRouteService({ store, drafts, tokenRegistry: new ScheduleToolTokenRegistry(),
    getScheduleOptions: () => configuration.options(),
    prepareScheduleInput: (value, context) => configuration.prepare(value, context),
    validateScheduleInput: (value) => configuration.validate(value),
    engine: { refresh() {}, dispatchRun: () => false }, notificationRegistry: new NotificationChannelRegistry(),
    getSession: (id) => ({ id, providerConfigId: "a", modelOverride: "a1" }) as RemoteSession });
  const draft = drafts.createDraft({ operation: "create", sourceSessionId: "source", input });
  const body = { sourceSessionId: "source", confirmationToken: draft.confirmationToken,
    settings: { providerConfigId: "b", model: "b1", notificationMode: "none", notificationChannelIds: [] } };
  const response = await route.handleAuthenticated({ method: "POST", pathname: `/schedule-drafts/${draft.id}/configure`, body });
  assert.equal(response?.statusCode, 200);
  const next = response!.body.draft as typeof draft;
  assert.notEqual(next.confirmationToken, draft.confirmationToken);
  assert.equal(next.input?.providerConfigId, "b");
  assert.equal(next.input?.providerDisplayName, "服务 B");
  const invalid = await route.handleAuthenticated({ method: "POST", pathname: `/schedule-drafts/${draft.id}/configure`,
    body: { ...body, confirmationToken: next.confirmationToken, settings: { providerConfigId: "a", model: "b1" } } });
  assert.equal(invalid?.body.error, "schedule_model_unavailable");
  catalog.providers[1]!.enabled = false;
  const unavailable = await route.handleAuthenticated({ method: "POST", pathname: `/schedule-drafts/${draft.id}/confirm`,
    body: { sourceSessionId: "source", confirmationToken: next.confirmationToken } });
  assert.equal(unavailable?.body.error, "schedule_provider_unavailable");
  assert.equal(store.listSchedules().total, 0);
  catalog.providers[1]!.enabled = true;
  assert.throws(() => drafts.confirmDraft({ draftId: draft.id, sourceSessionId: "source", confirmationToken: draft.confirmationToken! }), /token_invalid/);
  const restored = new ScheduleDraftService(store, { secret: "test" });
  assert.equal(restored.listPendingDrafts("source")[0]?.confirmationToken, next.confirmationToken);
  const confirmed = restored.confirmDraft({ draftId: draft.id, sourceSessionId: "source", confirmationToken: next.confirmationToken! });
  const schedule = store.getSchedule(confirmed.scheduleId!)!;
  const edited = await route.handleAuthenticated({ method: "POST", pathname: `/schedules/${schedule.id}/configure-draft`, body: { sourceSessionId: "source", expectedVersion: schedule.version, settings: { providerConfigId: "a", model: "a1" } } });
  assert.equal(edited?.statusCode, 200);
  assert.equal(store.getSchedule(schedule.id)?.providerConfigId, "b");
  const update = edited!.body.draft as typeof draft;
  drafts.confirmDraft({ draftId: update.id, sourceSessionId: "source", confirmationToken: update.confirmationToken! });
  assert.equal(store.getSchedule(schedule.id)?.providerConfigId, "a");
  const conflict = await route.handleAuthenticated({ method: "POST", pathname: `/schedules/${schedule.id}/configure-draft`, body: { sourceSessionId: "source", expectedVersion: 1, settings: { providerConfigId: "b", model: "b1" } } });
  assert.equal(conflict?.statusCode, 409);
});
