import assert from "node:assert/strict";
import test from "node:test";
import {
  messageContextSignature,
  normalizeMessageAttachments,
  normalizeMessageWorkspaceFileRefs,
  readableFileSize,
} from "./console-assets/console-session-message-context.js";

test("Console 消息附件只保留展示字段并限制数量", () => {
  const attachments = normalizeMessageAttachments([
    {
      originalName: "shot.png",
      kind: "image",
      size: 1024,
      relativePath: ".rcodex/attachments/shot.png",
      absolutePath: "/private/shot.png",
      mimeType: "image/png",
    },
    ...Array.from({ length: 8 }, (_, index) => ({
      originalName: `file-${index}.txt`,
      size: -10,
      relativePath: `.rcodex/attachments/file-${index}.txt`,
    })),
  ]);

  assert.equal(attachments.length, 5);
  assert.deepEqual(attachments[0], {
    name: "shot.png",
    kind: "image",
    size: 1024,
    relativePath: ".rcodex/attachments/shot.png",
    mimeType: "image/png",
  });
  assert.equal("absolutePath" in attachments[0], false);
  assert.equal(attachments[1]?.size, 0);
});

test("Console 消息工作区引用按路径去重并清洗", () => {
  const references = normalizeMessageWorkspaceFileRefs([
    { name: "a.ts", path: "src/a.ts", size: 12, absolutePath: "/data/src/a.ts" },
    { name: "重复", path: "src/a.ts", size: 18 },
    { path: "src/b.ts", size: 24 },
    { path: "" },
  ]);

  assert.deepEqual(references, [
    { name: "a.ts", path: "src/a.ts", size: 12 },
    { name: "b.ts", path: "src/b.ts", size: 24 },
  ]);
  assert.equal("absolutePath" in references[0], false);
});

test("Console 消息附件签名稳定且文件大小可读", () => {
  const left = {
    attachments: normalizeMessageAttachments([
      { originalName: "a.png", kind: "image", relativePath: "a.png" },
    ]),
    workspaceFileRefs: normalizeMessageWorkspaceFileRefs([{ path: "src/a.ts" }]),
  };
  const right = {
    workspaceFileRefs: normalizeMessageWorkspaceFileRefs([{ path: "src/a.ts" }]),
    attachments: normalizeMessageAttachments([
      { originalName: "a.png", kind: "image", relativePath: "a.png" },
    ]),
  };

  assert.equal(messageContextSignature(left), messageContextSignature(right));
  assert.equal(readableFileSize(0), "0 B");
  assert.equal(readableFileSize(1024), "1 KB");
  assert.equal(readableFileSize(1.5 * 1024 * 1024), "1.5 MB");
});
