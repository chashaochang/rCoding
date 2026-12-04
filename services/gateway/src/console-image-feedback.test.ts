import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { readAttachmentMultipart } from "./attachment-upload.js";
import type { RemoteSession } from "./session.js";
import { regionFromPoints, adjustImageRegion, comparisonSize, createImageFeedbackDraft,
  imageFeedbackSubmission, validateFeedbackCapacity } from "./console-assets/console-image-feedback-model.js";

test("标注按原图像素换算，反向拖动、越界及空选区有明确边界", () => {
  assert.deepEqual(regionFromPoints({ x: .8, y: .6 }, { x: .2, y: .1 }, 1000, 500),
    { x: 200, y: 50, width: 600, height: 250 });
  assert.deepEqual(regionFromPoints({ x: -1, y: 0 }, { x: 2, y: 2 }, 320, 240),
    { x: 0, y: 0, width: 320, height: 240 });
  assert.equal(regionFromPoints({ x: .5, y: .5 }, { x: .5, y: .5 }, 1000, 500), null);
  assert.equal(regionFromPoints({ x: NaN, y: 0 }, { x: 1, y: 1 }, 10, 10), null);
});

test("键盘标注移动及改变尺寸始终在原图内，两图共同尺寸不拉伸", () => {
  const region = { x: 90, y: 30, width: 10, height: 20 };
  assert.deepEqual(adjustImageRegion(region, "ArrowRight", false, 100, 100), region);
  assert.equal(adjustImageRegion(region, "ArrowLeft", true, 100, 100).width, 5);
  assert.deepEqual(comparisonSize({ width: 1200, height: 800 }, { width: 400, height: 1600 }),
    { width: 1200, height: 1600 });
});

test("快照保留原图字节、来源和区域；后续源数据替换不改变草稿", async () => {
  const target = { blob: new Blob(["original bytes"], { type: "image/png" }), width: 800, height: 600,
    source: { path: "shot.png", worktreePath: "/worktree", messageId: "m1" }, title: "当前" };
  const reference = { ...target, blob: new Blob(["before"], { type: "image/png" }), title: "之前" };
  const draft = await createImageFeedbackDraft({ sessionId: "s1", target, reference, note: "这里更紧凑",
    region: { x: 20, y: 10, width: 40, height: 30 }, annotatedBlob: new Blob(["marked"], { type: "image/png" }), id: "fixed" });
  target.blob = new Blob(["overwritten"]);
  assert.equal(draft.files.length, 3);
  assert.equal(await draft.files[0].text(), "original bytes");
  assert.equal(await draft.files[1].text(), "before");
  assert.equal(draft.metadata.target.source.messageId, "m1");
  assert.equal(draft.metadata.target.source.worktreePath, "/worktree");
  assert.equal(draft.metadata.target.sha256?.length, 64);
  assert.deepEqual(draft.metadata.region, { x: 20, y: 10, width: 40, height: 30 });
  const submission = imageFeedbackSubmission("  保留\n\n缩进  ", draft, "s1");
  assert.ok(submission.prompt.startsWith("  保留\n\n缩进  \n\n"));
  assert.ok(submission.prompt.includes("这里更紧凑"));
  assert.ok(submission.prompt.includes(draft.files[0].name));
  assert.throws(() => imageFeedbackSubmission("", draft, "other"), /会话/);
  assert.equal(imageFeedbackSubmission("  \n 原文  ", null, "s1").prompt, "  \n 原文  ");
});

test("草稿附件容量原子校验；不截断标注包；无区域无需标注文件", async () => {
  const target = { blob: new Blob(["a"], { type: "image/png" }), width: 100, height: 100 };
  const draft = await createImageFeedbackDraft({ sessionId: "s", target, note: "修改配色", id: "one" });
  assert.equal(draft.files.length, 1);
  assert.doesNotThrow(() => validateFeedbackCapacity(4, draft.files.length));
  assert.throws(() => validateFeedbackCapacity(4, 2), /5/);
  await assert.rejects(createImageFeedbackDraft({ sessionId: "s", target, note: " " }), /反馈/);
  await assert.rejects(createImageFeedbackDraft({ sessionId: "s", target: { ...target, width: 20000 }, note: "x" }), /尺寸/);
  await assert.rejects(createImageFeedbackDraft({ sessionId: "s", target, note: "x", region: { x: 90, y: 0, width: 30, height: 10 } }), /区域/);
});

test("反馈经过真实multipart保存为独立附件，原路径覆盖不改变已保存副本", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "rcoding-image-feedback-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = path.join(root, "result.png");
  const original = Buffer.from("original screenshot bytes");
  await writeFile(source, original);
  const draft = await createImageFeedbackDraft({ sessionId: "feedback", note: "缩小按钮", id: "upload",
    target: { blob: new Blob([await readFile(source)], { type: "image/png" }), width: 800, height: 600, source: { path: source } } });
  const body = new FormData();
  for (const file of draft.files) body.append("files", file, file.name);
  const request = new Request("http://localhost/", { method: "POST", body });
  const stream = Object.assign(new PassThrough(), { headers: { "content-type": request.headers.get("content-type")! } });
  const directory = path.join(root, ".rcodex/attachments/feedback"); await mkdir(directory, { recursive: true });
  const result = readAttachmentMultipart(stream as never, { id: "feedback", workspacePath: root } as RemoteSession, directory);
  stream.end(Buffer.from(await request.arrayBuffer()));
  const [saved] = await result;
  await writeFile(source, "new screenshot bytes");
  assert.equal(saved.kind, "image");
  assert.equal(saved.originalName, draft.files[0].name);
  assert.notEqual(saved.absolutePath, source);
  assert.deepEqual(await readFile(saved.absolutePath), original);
  assert.equal((await readFile(source)).toString(), "new screenshot bytes");
});
