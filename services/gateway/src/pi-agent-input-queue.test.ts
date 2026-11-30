import test from "node:test";
import assert from "node:assert/strict";
import { PiAgentInputQueue } from "./pi-agent-input-queue.js";

test("插话与排队：同文不同 ID 按 SDK 优先级消费，重复提交不重复发送", async () => {
  const updates: any[] = []; let sends = 0;
  const queue = new PiAgentInputQueue(update => updates.push(update));
  const send = async () => { sends++; return "queued" as const; };
  await queue.submit("follow", "相同", "followUp", send);
  await queue.submit("steer", "相同", "steer", send);
  await queue.submit("steer", "相同", "steer", send);
  assert.equal(sends, 2);
  queue.consume("相同"); queue.consume("相同");
  assert.deepEqual(updates.filter(u => u.status === "sent").map(u => u.inputId), ["steer", "follow"]);
  await assert.rejects(queue.submit("steer", "不同", "steer", send), /标识/);
});

test("输入队列：异步接收期间消费不回退状态；并发同 ID 单飞", async () => {
  const updates: any[] = []; let finish!: (value: "queued") => void; let sends = 0;
  const queue = new PiAgentInputQueue(update => updates.push(update));
  const send = () => { sends++; return new Promise<"queued">(r => { finish = r; }); };
  const first = queue.submit("id", "内容", "steer", send);
  const duplicate = queue.submit("id", "内容", "steer", send);
  await Promise.resolve();
  queue.consume("内容"); finish("queued");
  await Promise.all([first, duplicate]);
  assert.equal(sends, 1);
  assert.equal(updates.at(-1).status, "sent");
});

test('图像队列按内容摘要幂等、消费释放8MiB预算', async () => {
  const queue = new PiAgentInputQueue(() => {});
  let calls = 0;
  const send = async () => { calls++; return 'queued' as const; };
  const image = { fingerprint: 'image-a', bytes: 4 * 1024 * 1024 };
  await queue.submit('a', 'same', 'steer', send, image);
  await queue.submit('a', 'same', 'steer', send, image);
  await assert.rejects(queue.submit('a', 'same', 'steer', send, { ...image, fingerprint: 'b' }), /标识/);
  await queue.submit('b', 'same', 'steer', send, { ...image, fingerprint: 'b' });
  await assert.rejects(queue.submit('c', 'same', 'steer', send, image), /上限/);
  assert.equal(queue.consume('same', 'b'), 'b');
  await queue.submit('c', 'same', 'steer', send, image);
  assert.equal(calls, 3);
  queue.close();
});

test("输入队列：结束竞态、SDK 拒绝及限额均不静默丢失", async () => {
  const updates: any[] = [];
  const queue = new PiAgentInputQueue(update => updates.push(update));
  let finish!: (value: "queued") => void;
  const pending = queue.submit("id", "内容", "steer", () => new Promise(r => { finish = r; }));
  await Promise.resolve();
  queue.close(); finish("queued");
  await assert.rejects(pending, /结束/);
  assert.equal(updates.at(-1).status, "cancelled");
  await assert.rejects(queue.submit("late", "内容", "steer", async () => "queued"), /结束/);
  const bounded = new PiAgentInputQueue(update => updates.push(update));
  await assert.rejects(bounded.submit("fail", "失败", "steer", async () => { throw new Error("sdk"); }), /sdk/);
  assert.equal(updates.at(-1).status, "failed");
  for (let i = 0; i < 32; i++) await bounded.submit(`q${i}`, "内容", "steer", async () => "queued");
  await assert.rejects(bounded.submit("overflow", "内容", "steer", async () => "queued"), /上限/);
  await assert.rejects(bounded.submit("long", "x".repeat(65_537), "steer", async () => "queued"), /过长/);
  bounded.close();
  assert.equal(updates.filter(u => u.status === "cancelled").length, 33);
});
