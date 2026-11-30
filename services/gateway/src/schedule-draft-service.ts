import {
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type { ServerMessage } from "./protocol.js";
import {
  computeNextRunAt,
  parseScheduleInput,
  type ScheduleDraft,
  type ScheduleDraftOperation,
  type ScheduleInput,
} from "./schedule.js";
import { ScheduleStore } from "./schedule-store.js";

const DRAFT_TTL_MS = 30 * 60 * 1_000;

export interface ScheduleDraftRequest {
  operation: ScheduleDraftOperation;
  sourceSessionId: string;
  scheduleId?: string;
  expectedVersion?: number;
  input?: unknown;
}

export interface PublicScheduleDraft {
  id: string;
  operation: ScheduleDraftOperation;
  sourceSessionId: string;
  scheduleId?: string;
  expectedVersion?: number;
  configurationRevision?: number;
  input?: ScheduleInput;
  status: ScheduleDraft["status"];
  confirmationToken?: string;
  runId?: string;
  createdAt: string;
  expiresAt: string;
  confirmedAt?: string;
  cancelledAt?: string;
}

export interface ScheduleDraftServiceOptions {
  secret?: string | Buffer;
  now?: () => Date;
  createId?: (prefix: "draft" | "schedule") => string;
  /** @deprecated hmac-v1 令牌必须由稳定密钥和草稿元数据确定性生成。 */
  createToken?: () => string;
  onEvent?: (event: ServerMessage) => void;
}

function requiredId(value: unknown, errorCode: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(errorCode);
  }
  const normalized = value.trim();
  if (normalized.length > 200) {
    throw new Error(errorCode);
  }
  return normalized;
}

export class ScheduleDraftService {
  private readonly secret: string | Buffer;
  private readonly now: () => Date;
  private readonly createId: (prefix: "draft" | "schedule") => string;
  private readonly onEvent?: (event: ServerMessage) => void;

  constructor(
    private readonly store: ScheduleStore,
    options: ScheduleDraftServiceOptions = {},
  ) {
    this.secret = options.secret ?? randomBytes(32);
    this.now = options.now ?? (() => new Date());
    this.createId = options.createId ?? ((prefix) => `${prefix}-${randomUUID()}`);
    this.onEvent = options.onEvent;
  }

  createDraft(request: ScheduleDraftRequest): PublicScheduleDraft {
    const sourceSessionId = requiredId(
      request.sourceSessionId,
      "schedule_draft_source_session_required",
    );
    const now = this.now();
    const operation = request.operation;
    let input: ScheduleInput | undefined;
    let scheduleId: string | undefined;
    let expectedVersion: number | undefined;

    if (operation === "create") {
      if (request.scheduleId !== undefined || request.expectedVersion !== undefined) {
        throw new Error("schedule_draft_create_target_not_allowed");
      }
      input = parseScheduleInput(request.input, now);
    } else {
      scheduleId = requiredId(request.scheduleId, "schedule_draft_target_required");
      const target = this.store.getSchedule(scheduleId);
      if (!target) {
        throw new Error("schedule_not_found");
      }
      if (!Number.isInteger(request.expectedVersion)) {
        throw new Error("schedule_draft_expected_version_required");
      }
      expectedVersion = Number(request.expectedVersion);
      if (expectedVersion !== target.version) {
        throw new Error("schedule_version_conflict");
      }
      if (operation === "update") {
        input = parseScheduleInput(request.input, now);
      } else if (request.input !== undefined) {
        throw new Error("schedule_draft_input_not_allowed");
      }
    }

    const createdAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + DRAFT_TTL_MS).toISOString();
    const draftId = this.createId("draft");
    const confirmationToken = this.createConfirmationToken({
      id: draftId,
      sourceSessionId,
      expiresAt,
    });
    const draft: ScheduleDraft = {
      id: draftId,
      operation,
      sourceSessionId,
      scheduleId,
      expectedVersion,
      input,
      status: "pending",
      confirmationTokenVersion: "hmac-v1",
      confirmationTokenHash: this.hashToken(confirmationToken),
      createdAt,
      expiresAt,
    };
    this.store.saveDraft(draft);

    const publicDraft = this.toPublicDraft(draft, confirmationToken);
    this.emit({
      type: "schedule-draft",
      sessionId: sourceSessionId,
      timestamp: createdAt,
      payload: { draft: publicDraft },
    });
    return publicDraft;
  }

  confirmDraft(input: {
    draftId: string;
    confirmationToken: string;
    sourceSessionId: string;
  }): PublicScheduleDraft {
    const draft = this.requireDraft(input.draftId);
    this.assertSourceSession(draft, input.sourceSessionId);
    this.assertToken(draft, input.confirmationToken);

    if (draft.status === "confirmed") {
      return this.toPublicDraft(draft, input.confirmationToken);
    }
    if (draft.status !== "pending") {
      throw new Error("schedule_draft_not_pending");
    }

    const now = this.now();
    if (Date.parse(draft.expiresAt) <= now.getTime()) {
      const expired = this.store.updateDraft(draft.id, (current) => ({
        ...current,
        status: "expired",
      }));
      this.emitUpdated(expired, now);
      throw new Error("schedule_draft_expired");
    }

    const result = this.applyDraft(draft, now);
    const confirmed = this.store.updateDraft(draft.id, (current) => ({
      ...current,
      status: "confirmed",
      resultScheduleId: result.scheduleId,
      resultRunId: result.runId,
      confirmedAt: now.toISOString(),
    }));
    this.emitUpdated(confirmed, now);
    return this.toPublicDraft(confirmed, input.confirmationToken);
  }

  editableDraft(input: { draftId: string; sourceSessionId: string; confirmationToken: string }): ScheduleDraft {
    const draft = this.requireDraft(input.draftId);
    this.assertSourceSession(draft, input.sourceSessionId);
    this.assertToken(draft, input.confirmationToken);
    if (draft.status !== "pending") throw new Error("schedule_draft_not_pending");
    if (Date.parse(draft.expiresAt) <= this.now().getTime()) throw new Error("schedule_draft_expired");
    if (!draft.input || (draft.operation !== "create" && draft.operation !== "update")) throw new Error("schedule_draft_input_not_allowed");
    return draft;
  }

  configureDraft(input: { draftId: string; sourceSessionId: string; confirmationToken: string; input: ScheduleInput }): PublicScheduleDraft {
    const draft = this.editableDraft(input);
    const configurationRevision = (draft.configurationRevision ?? 0) + 1;
    // 配置改变后旧确认卡必须失效；修订号参与稳定签名，重启后仍可恢复新卡。
    const confirmationToken = this.createConfirmationToken({ ...draft, configurationRevision });
    const updated = this.store.updateDraft(draft.id, (current) => ({ ...current,
      input: parseScheduleInput(input.input, this.now()), configurationRevision,
      confirmationTokenHash: this.hashToken(confirmationToken) }));
    this.emitUpdated(updated, this.now());
    return this.toPublicDraft(updated, confirmationToken);
  }

  cancelDraft(input: {
    draftId: string;
    sourceSessionId: string;
  }): PublicScheduleDraft {
    const draft = this.requireDraft(input.draftId);
    this.assertSourceSession(draft, input.sourceSessionId);
    if (draft.status !== "pending") {
      throw new Error("schedule_draft_not_pending");
    }
    const now = this.now();
    const cancelled = this.store.updateDraft(draft.id, (current) => ({
      ...current,
      status: "cancelled",
      cancelledAt: now.toISOString(),
    }));
    this.emitUpdated(cancelled, now);
    return this.toPublicDraft(cancelled);
  }

  getDraft(draftId: string): PublicScheduleDraft | undefined {
    const draft = this.store.getDraft(draftId);
    return draft ? this.toPublicDraft(draft) : undefined;
  }

  listPendingDrafts(sourceSessionId: string, limit = 20): PublicScheduleDraft[] {
    const normalizedSessionId = requiredId(
      sourceSessionId,
      "schedule_draft_source_session_required",
    );
    const boundedLimit = Math.max(1, Math.min(20, Math.floor(limit)));
    const now = this.now().getTime();
    const pending: PublicScheduleDraft[] = [];
    for (const draft of this.store.listDraftsBySourceSession(normalizedSessionId)) {
      if (
        draft.status !== "pending"
        || draft.confirmationTokenVersion !== "hmac-v1"
        || Date.parse(draft.expiresAt) <= now
      ) {
        continue;
      }
      const confirmationToken = this.createConfirmationToken(draft);
      if (!this.matchesStoredToken(draft, confirmationToken)) {
        continue;
      }
      pending.push(this.toPublicDraft(draft, confirmationToken));
      if (pending.length >= boundedLimit) {
        break;
      }
    }
    return pending;
  }

  private applyDraft(
    draft: ScheduleDraft,
    now: Date,
  ): { scheduleId?: string; runId?: string } {
    if (draft.operation === "create") {
      if (!draft.input) {
        throw new Error("schedule_draft_input_missing");
      }
      const scheduleId = this.createId("schedule");
      const timestamp = now.toISOString();
      this.store.createSchedule({
        ...draft.input,
        id: scheduleId,
        version: 1,
        status: "active",
        consecutiveFailures: 0,
        nextRunAt: computeNextRunAt(draft.input.trigger, now),
        sourceSessionId: draft.sourceSessionId,
        createdBy: "llm",
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      return { scheduleId };
    }

    const scheduleId = requiredId(draft.scheduleId, "schedule_draft_target_required");
    const expectedVersion = draft.expectedVersion;
    if (!Number.isInteger(expectedVersion)) {
      throw new Error("schedule_draft_expected_version_required");
    }

    if (draft.operation === "update") {
      if (!draft.input) {
        throw new Error("schedule_draft_input_missing");
      }
      const updated = this.store.updateSchedule(
        scheduleId,
        expectedVersion!,
        (current) => ({
          ...current,
          ...draft.input!,
          status: current.status,
          consecutiveFailures: current.consecutiveFailures,
          nextRunAt: current.status === "active"
            ? computeNextRunAt(draft.input!.trigger, now)
            : current.nextRunAt,
        }),
      );
      return { scheduleId: updated.id };
    }

    if (draft.operation === "pause") {
      const updated = this.store.updateSchedule(
        scheduleId,
        expectedVersion!,
        (current) => ({ ...current, status: "paused" }),
      );
      return { scheduleId: updated.id };
    }

    if (draft.operation === "resume") {
      const updated = this.store.updateSchedule(
        scheduleId,
        expectedVersion!,
        (current) => ({
          ...current,
          status: "active",
          consecutiveFailures: 0,
          nextRunAt: computeNextRunAt(current.trigger, now),
        }),
      );
      return { scheduleId: updated.id };
    }

    if (draft.operation === "delete") {
      this.store.deleteSchedule(scheduleId, expectedVersion!);
      return { scheduleId };
    }

    const run = this.store.createRun({
      scheduleId,
      plannedAt: now.toISOString(),
      now: now.toISOString(),
    });
    return { scheduleId, runId: run.id };
  }

  private requireDraft(draftId: string): ScheduleDraft {
    const normalized = requiredId(draftId, "schedule_draft_id_required");
    const draft = this.store.getDraft(normalized);
    if (!draft) {
      throw new Error("schedule_draft_not_found");
    }
    return draft;
  }

  private assertSourceSession(
    draft: ScheduleDraft,
    sourceSessionId: string,
  ): void {
    if (
      draft.sourceSessionId
      !== requiredId(sourceSessionId, "schedule_draft_source_session_required")
    ) {
      throw new Error("schedule_draft_session_mismatch");
    }
  }

  private assertToken(draft: ScheduleDraft, token: string): void {
    if (typeof token !== "string" || token.length === 0) {
      throw new Error("schedule_draft_token_invalid");
    }
    if (!this.matchesStoredToken(draft, token)) {
      throw new Error("schedule_draft_token_invalid");
    }
  }

  private matchesStoredToken(draft: ScheduleDraft, token: string): boolean {
    const actual = Buffer.from(this.hashToken(token), "hex");
    const expected = Buffer.from(draft.confirmationTokenHash, "hex");
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  }

  private createConfirmationToken(input: {
    id: string;
    sourceSessionId: string;
    expiresAt: string;
    configurationRevision?: number;
  }): string {
    const signature = createHmac("sha256", this.secret)
      .update("schedule-draft\0")
      .update(input.id)
      .update("\0")
      .update(input.sourceSessionId)
      .update("\0")
      .update(input.expiresAt)
      .update(input.configurationRevision ? `\0${input.configurationRevision}` : "")
      .digest("base64url");
    return `hmac-v1.${signature}`;
  }

  private hashToken(token: string): string {
    return createHmac("sha256", this.secret).update(token).digest("hex");
  }

  private toPublicDraft(
    draft: ScheduleDraft,
    confirmationToken?: string,
  ): PublicScheduleDraft {
    return {
      id: draft.id,
      operation: draft.operation,
      sourceSessionId: draft.sourceSessionId,
      scheduleId: draft.resultScheduleId ?? draft.scheduleId,
      expectedVersion: draft.expectedVersion,
      configurationRevision: draft.configurationRevision,
      input: draft.input,
      status: draft.status,
      confirmationToken: draft.status === "pending" ? confirmationToken : undefined,
      runId: draft.resultRunId,
      createdAt: draft.createdAt,
      expiresAt: draft.expiresAt,
      confirmedAt: draft.confirmedAt,
      cancelledAt: draft.cancelledAt,
    };
  }

  private emitUpdated(draft: ScheduleDraft, now: Date): void {
    this.emit({
      type: "schedule-draft-updated",
      sessionId: draft.sourceSessionId,
      timestamp: now.toISOString(),
      payload: {
        draftId: draft.id,
        status: draft.status,
        scheduleId: draft.resultScheduleId ?? draft.scheduleId,
        runId: draft.resultRunId,
        ...(draft.status === "pending" ? { draft: this.toPublicDraft(draft, this.createConfirmationToken(draft)) } : {}),
      },
    });
  }

  private emit(event: ServerMessage): void {
    this.onEvent?.(event);
  }
}
