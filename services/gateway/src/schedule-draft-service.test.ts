import assert from "node:assert/strict";
import test from "node:test";
import type { ServerMessage } from "./protocol.js";
import {
  ScheduleDraftService,
  type ScheduleDraftRequest,
} from "./schedule-draft-service.js";
import { ScheduleStore } from "./schedule-store.js";
import type { ScheduleDefinition } from "./schedule.js";

const NOW = new Date("2026-08-23T00:00:00.000Z");

function createInput() {
  return {
    name: "每日 AI 新闻",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索 AI 新闻",
    notificationChannelIds: [],
  };
}

function existingSchedule(): ScheduleDefinition {
  return {
    id: "schedule-existing",
    version: 3,
    name: "已有任务",
    description: "",
    executionMode: "assistant",
    trigger: {
      type: "cron",
      expression: "0 8 * * *",
      timezone: "Asia/Shanghai",
    },
    prompt: "搜索新闻",
    notificationChannelIds: [],
    notifyOnFailure: true,
    notificationSummaryMaxChars: 800,
    status: "active",
    maxRuntimeSeconds: 900,
    maxHeartbeatWaitSeconds: 600,
    maxConsecutiveFailures: 3,
    consecutiveFailures: 0,
    nextRunAt: "2026-08-24T00:00:00.000Z",
    createdAt: NOW.toISOString(),
    updatedAt: NOW.toISOString(),
  };
}

function createService(seedSchedules: ScheduleDefinition[] = []) {
  const events: ServerMessage[] = [];
  const store = new ScheduleStore({ schedules: seedSchedules });
  let idCounter = 0;
  const service = new ScheduleDraftService(store, {
    secret: "test-secret",
    now: () => new Date(NOW),
    createId: (prefix) => `${prefix}-${++idCounter}`,
    createToken: () => "confirm-token",
    onEvent: (event) => events.push(event),
  });
  return { service, store, events };
}

test("LLM 创建操作只生成草稿，确认后才创建活动任务", () => {
  const { service, store, events } = createService();
  const proposal = service.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });

  assert.equal(store.listSchedules().total, 0);
  assert.match(proposal.confirmationToken ?? "", /^hmac-v1\./);
  assert.equal(proposal.status, "pending");
  assert.equal(events[0]?.type, "schedule-draft");
  assert.equal(
    "confirmationTokenHash" in (events[0]?.payload.draft ?? {}),
    false,
  );

  const confirmed = service.confirmDraft({
    draftId: proposal.id,
    confirmationToken: proposal.confirmationToken,
    sourceSessionId: "session-1",
  });

  assert.equal(confirmed.status, "confirmed");
  assert.equal(store.listSchedules().total, 1);
  assert.equal(store.getSchedule(confirmed.scheduleId ?? "")?.status, "active");
  assert.equal(events.at(-1)?.type, "schedule-draft-updated");
});

test("重复确认返回同一任务且不会重复创建", () => {
  const { service, store } = createService();
  const proposal = service.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });
  const input = {
    draftId: proposal.id,
    confirmationToken: proposal.confirmationToken,
    sourceSessionId: "session-1",
  };

  const first = service.confirmDraft(input);
  const second = service.confirmDraft(input);

  assert.equal(first.scheduleId, second.scheduleId);
  assert.equal(store.listSchedules().total, 1);
});

test("确认令牌绑定来源会话且磁盘草稿只保存哈希", () => {
  const { service, store } = createService();
  const proposal = service.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });
  const stored = store.getDraft(proposal.id);

  assert.notEqual(stored?.confirmationTokenHash, proposal.confirmationToken);
  assert.equal(stored?.confirmationTokenVersion, "hmac-v1");
  assert.equal("confirmationToken" in (stored ?? {}), false);
  assert.throws(
    () => service.confirmDraft({
      draftId: proposal.id,
      confirmationToken: proposal.confirmationToken,
      sourceSessionId: "session-2",
    }),
    /schedule_draft_session_mismatch/,
  );
  assert.throws(
    () => service.confirmDraft({
      draftId: proposal.id,
      confirmationToken: "wrong-token",
      sourceSessionId: "session-1",
    }),
    /schedule_draft_token_invalid/,
  );
});

test("待确认草稿按来源会话有界返回并可重建同一令牌", () => {
  let current = new Date(NOW);
  let idCounter = 0;
  const store = new ScheduleStore();
  const service = new ScheduleDraftService(store, {
    secret: "stable-test-secret",
    now: () => new Date(current),
    createId: (prefix) => `${prefix}-${++idCounter}`,
  });

  const first = service.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });
  service.cancelDraft({
    draftId: service.createDraft({
      operation: "create",
      sourceSessionId: "session-1",
      input: createInput(),
    }).id,
    sourceSessionId: "session-1",
  });
  service.createDraft({
    operation: "create",
    sourceSessionId: "session-2",
    input: createInput(),
  });
  for (let index = 0; index < 21; index += 1) {
    current = new Date(NOW.getTime() + (index + 1) * 1_000);
    service.createDraft({
      operation: "create",
      sourceSessionId: "session-1",
      input: createInput(),
    });
  }

  const pending = service.listPendingDrafts("session-1", 20);
  assert.equal(pending.length, 20);
  assert.equal(pending.every((draft) => draft.status === "pending"), true);
  assert.equal(pending.every((draft) => draft.sourceSessionId === "session-1"), true);
  assert.equal(pending.some((draft) => draft.id === first.id), false);
  const latest = pending[0];
  assert.ok(latest?.confirmationToken);
  assert.equal(
    service.listPendingDrafts("session-1", 20)[0]?.confirmationToken,
    latest.confirmationToken,
  );

  current = new Date(NOW.getTime() + 31 * 60 * 1_000);
  assert.deepEqual(service.listPendingDrafts("session-1", 20), []);
});

test("旧随机令牌草稿不会被伪造为可恢复确认令牌", () => {
  const store = new ScheduleStore({
    drafts: [{
      id: "legacy-draft",
      operation: "create",
      sourceSessionId: "session-1",
      input: createInput() as never,
      status: "pending",
      confirmationTokenHash: "0".repeat(64),
      createdAt: NOW.toISOString(),
      expiresAt: new Date(NOW.getTime() + 60_000).toISOString(),
    }],
  });
  const service = new ScheduleDraftService(store, {
    secret: "stable-test-secret",
    now: () => new Date(NOW),
  });

  assert.deepEqual(service.listPendingDrafts("session-1", 20), []);
});

test("修改草稿使用目标版本防止覆盖后台新状态", () => {
  const { service, store } = createService([existingSchedule()]);
  const proposal = service.createDraft({
    operation: "update",
    sourceSessionId: "session-1",
    scheduleId: "schedule-existing",
    expectedVersion: 3,
    input: { ...createInput(), name: "LLM 新名称" },
  });
  store.updateSchedule("schedule-existing", 3, (schedule) => ({
    ...schedule,
    name: "后台先修改",
  }));

  assert.throws(
    () => service.confirmDraft({
      draftId: proposal.id,
      confirmationToken: proposal.confirmationToken,
      sourceSessionId: "session-1",
    }),
    /schedule_version_conflict/,
  );
  assert.equal(store.getSchedule("schedule-existing")?.name, "后台先修改");
});

test("暂停、恢复、删除和立即执行均经过确认", () => {
  const operations: ScheduleDraftRequest["operation"][] = [
    "pause",
    "resume",
    "run_once",
    "delete",
  ];
  const { service, store } = createService([existingSchedule()]);

  let version = 3;
  for (const operation of operations) {
    const proposal = service.createDraft({
      operation,
      sourceSessionId: "session-1",
      scheduleId: "schedule-existing",
      expectedVersion: version,
    });
    const confirmed = service.confirmDraft({
      draftId: proposal.id,
      confirmationToken: proposal.confirmationToken,
      sourceSessionId: "session-1",
    });

    if (operation === "pause") {
      assert.equal(store.getSchedule("schedule-existing")?.status, "paused");
      version += 1;
    } else if (operation === "resume") {
      assert.equal(store.getSchedule("schedule-existing")?.status, "active");
      version += 1;
    } else if (operation === "run_once") {
      assert.ok(confirmed.runId);
      assert.equal(store.listRuns().total, 1);
    } else {
      assert.equal(store.getSchedule("schedule-existing"), undefined);
    }
  }
});

test("取消和过期草稿不能确认", () => {
  let current = new Date(NOW);
  const store = new ScheduleStore();
  const service = new ScheduleDraftService(store, {
    secret: "test-secret",
    now: () => new Date(current),
    createId: () => "draft-1",
    createToken: () => "confirm-token",
  });
  const proposal = service.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });
  service.cancelDraft({
    draftId: proposal.id,
    sourceSessionId: "session-1",
  });
  assert.throws(
    () => service.confirmDraft({
      draftId: proposal.id,
      confirmationToken: proposal.confirmationToken,
      sourceSessionId: "session-1",
    }),
    /schedule_draft_not_pending/,
  );

  const second = new ScheduleDraftService(new ScheduleStore(), {
    secret: "test-secret",
    now: () => new Date(current),
    createId: () => "draft-2",
    createToken: () => "confirm-token",
  });
  const expiring = second.createDraft({
    operation: "create",
    sourceSessionId: "session-1",
    input: createInput(),
  });
  current = new Date("2026-08-23T00:31:00.000Z");
  assert.throws(
    () => second.confirmDraft({
      draftId: expiring.id,
      confirmationToken: expiring.confirmationToken,
      sourceSessionId: "session-1",
    }),
    /schedule_draft_expired/,
  );
});
