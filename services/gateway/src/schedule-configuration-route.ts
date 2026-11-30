import { parseScheduleInput, type ScheduleInput } from "./schedule.js";
import type { ScheduleRouteRequest, ScheduleRouteResult } from "./schedule-route.js";
import type { ScheduleDraftService } from "./schedule-draft-service.js";
import type { ScheduleStore } from "./schedule-store.js";

export type PrepareScheduleInput = (input: ScheduleInput, context?: { sourceSessionId?: string; existing?: ScheduleInput }) => Promise<ScheduleInput>;

export async function handleScheduleConfigurationRoute(request: ScheduleRouteRequest, options: {
  store: ScheduleStore; drafts: ScheduleDraftService; prepare: PrepareScheduleInput; now: () => Date;
  sessionExists: (id: string) => boolean;
}): Promise<ScheduleRouteResult | undefined> {
  const draftMatch = request.pathname.match(/^\/schedule-drafts\/([^/]+)\/configure$/);
  const scheduleMatch = request.pathname.match(/^\/schedules\/([^/]+)\/configure-draft$/);
  if (request.method !== "POST" || (!draftMatch && !scheduleMatch)) return undefined;
  const body = request.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("schedule_input_invalid");
  const sourceSessionId = typeof body.sourceSessionId === "string" ? body.sourceSessionId.trim() : "";
  if (!sourceSessionId || !options.sessionExists(sourceSessionId)) throw new Error("schedule_source_session_not_found");
  const settings = body.settings as Record<string, unknown> | undefined;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("schedule_input_invalid");
  // 配置面板只能修改执行模型和投递；不能借此覆盖任务时间、状态或工作区。
  const patch: Record<string, unknown> = {};
  for (const key of ["providerConfigId", "model", "reasoningEffort", "serviceTier", "notificationMode", "notificationChannelIds"]) {
    if (Object.hasOwn(settings, key)) patch[key] = settings[key];
  }
  if (draftMatch) {
    const identity = { draftId: decodeURIComponent(draftMatch[1]!), sourceSessionId,
      confirmationToken: typeof body.confirmationToken === "string" ? body.confirmationToken : "" };
    const old = options.drafts.editableDraft(identity);
    const input = await options.prepare(parseScheduleInput({ ...old.input, ...patch }, options.now()), { sourceSessionId, existing: old.input });
    return { statusCode: 200, body: { ok: true, draft: options.drafts.configureDraft({ ...identity, input }) } };
  }
  const schedule = options.store.getSchedule(decodeURIComponent(scheduleMatch![1]!));
  if (!schedule) throw new Error("schedule_not_found");
  if (body.expectedVersion !== schedule.version) throw new Error("schedule_version_conflict");
  const input = await options.prepare(parseScheduleInput({ ...schedule, ...patch }, options.now()), { sourceSessionId, existing: schedule });
  const draft = options.drafts.createDraft({ operation: "update", sourceSessionId, scheduleId: schedule.id,
    expectedVersion: schedule.version, input });
  return { statusCode: 200, body: { ok: true, draft } };
}
