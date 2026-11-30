import assert from "node:assert/strict";
import test from "node:test";
import { IlinkBindingService } from "./ilink-binding-service.js";
import { ScheduleStore } from "./schedule-store.js";

function fixture() {
  let now = 0, seq = 0, polls = 0;
  const store = new ScheduleStore();
  const old = store.saveChannel({ id: "old", type: "ilink", name: "我的微信", enabled: false,
    status: "disabled", accountId: "bot", recipientId: "user", token: "old-token", baseUrl: "https://example.invalid",
    createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() });
  let status: any = { status: "confirmed", credentials: { accountId: "bot", userId: "user", token: "new-token", baseUrl: "https://example.invalid" } };
  let gate: Promise<void> | undefined;
  const service = new IlinkBindingService({ store, now: () => new Date(now), createId: (p) => `${p}-${++seq}`,
    renderQr: async () => "<svg/>", client: () => ({ createQrCode: async () => ({ qrCode: "q", scanContent: "https://example.invalid/q", baseUrl: "https://example.invalid" }),
      getQrStatus: async () => { polls++; await gate; return status; } }) });
  return { service, store, old, polls: () => polls, setNow: (v: number) => now = v,
    setStatus: (v: any) => status = v, setGate: (v: Promise<void>) => gate = v };
}

test("原渠道扫码保持 ID、名称、禁用和创建时间，响应不暴露凭据", async () => {
  const f = fixture(); const qr = await f.service.create("old");
  const result = await f.service.poll(qr.bindingId);
  assert.equal(result.status, "confirmed");
  assert.equal(f.store.listChannels().length, 1);
  assert.equal(f.store.getChannel("old")?.token, "new-token");
  assert.equal(f.store.getChannel("old")?.name, "我的微信");
  assert.equal(f.store.getChannel("old")?.enabled, false);
  assert.doesNotMatch(JSON.stringify(result), /new-token|old-token/);
});

test("扫码账号不符不覆盖渠道、不新建其他渠道", async () => {
  const f = fixture(); const qr = await f.service.create("old");
  f.setStatus({ status: "confirmed", credentials: { accountId: "other", userId: "other-user", token: "bad", baseUrl: "https://example.invalid" } });
  await assert.rejects(f.service.poll(qr.bindingId), /ilink_binding_account_mismatch/);
  assert.deepEqual(f.store.getChannel("old"), f.old);
  assert.equal(f.store.listChannels().length, 1);
});

test("同一微信用户重登允许机器人标识更新，仍保留原渠道", async () => {
  const f = fixture(); const qr = await f.service.create("old");
  f.setStatus({ status: "confirmed", credentials: { accountId: "new-bot", userId: "user", token: "fresh", baseUrl: "https://example.invalid" } });
  await f.service.poll(qr.bindingId);
  assert.equal(f.store.getChannel("old")?.accountId, "new-bot");
  assert.equal(f.store.listChannels().length, 1);
});

test("取消和过期均阻止迟到确认写入；并发轮询只请求一次上游", async () => {
  for (const mode of ["cancel", "expire", "delete", "replace"]) {
    const f = fixture(); const qr = await f.service.create("old");
    let release!: () => void; f.setGate(new Promise((r) => release = r));
    const polls = [f.service.poll(qr.bindingId), f.service.poll(qr.bindingId)];
    if (mode === "cancel") f.service.cancel(qr.bindingId);
    if (mode === "expire") f.setNow(300_001);
    if (mode === "delete") f.store.deleteChannel("old");
    if (mode === "replace") f.store.saveChannel({ ...f.old, token: "replacement" });
    release();
    const results = await Promise.allSettled(polls);
    assert.equal(f.polls(), 1);
    assert.ok(results.every((r) => r.status === "rejected"));
    assert.notEqual(f.store.getChannel("old")?.token, "new-token");
  }
});
