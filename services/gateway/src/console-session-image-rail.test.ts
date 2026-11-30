import assert from "node:assert/strict";
import test from "node:test";
import { createSessionImageCatalog } from "./console-assets/console-session-image-rail.js";

const session = { id: "s1", workspacePath: "/workspace" };
const origin = "https://console.example";
test("图片目录取最近六图，包含折叠过程生成图与本机 Markdown 链接", () => {
  const collect = createSessionImageCatalog();
  const views = Array.from({ length: 8 }, (_, index) => ({ id: String(index),
    kind: "assistant", text: `[截图 ${index}](shots/${index}.png)` }));
  const images = collect(views, session, origin);
  assert.equal(images.length, 6);
  assert.equal(images[0].href, "shots/2.png");
  const next = collect([...views, { kind: "stage", events: [{ kind: "generated-image",
    images: [{ relativePath: "generated/new.png", revisedPrompt: "最新" }] }] }], session, origin);
  assert.equal(next.length, 6);
  assert.equal(next.at(-1)?.path, "generated/new.png");
});
test("图片目录拒绝外站和伪协议链接，代码示例不当图片，跨会话不串项", () => {
  const collect = createSessionImageCatalog();
  const text = '[外站](https://foreign.example/x.png)\n[脚本](javascript:x.png)\n```md\n[样例](code.png)\n```\n[真实](https://console.example/workspace/图.png)';
  assert.equal(collect([{ id: "m1", text }], session, origin).length, 1);
  assert.equal(collect([{ id: "m1", text: "" }], { ...session, id: "s2" }, origin).length, 0);
  assert.equal(collect([{ id: "m1", text }], null, origin).length, 0);
});
test("图片目录去重相对链接与生成图，流式改写不保留旧图", () => {
  const collect = createSessionImageCatalog();
  const views = [{ id: "g", images: [{ relativePath: "same.png" }] },
    { id: "m", text: "![同图](./same.png)" }];
  assert.equal(collect(views, session, origin).length, 1);
  assert.equal(collect([{ id: "m", text: "撤回链接" }], session, origin).length, 0);
});
test("只读取已加载且有界消息，超长内容不会形成无界扫描", () => {
  const collect = createSessionImageCatalog();
  const views = [{ id: "old", text: "[旧](old.png)" },
    ...Array.from({ length: 1000 }, (_, index) => ({ id: `n${index}`, text: "普通消息" }))];
  assert.equal(collect(views, session, origin).length, 0);
  assert.equal(collect([{ id: "large", text: "x".repeat(1024 * 1024) + "[新](new.png)" }], session, origin)[0].href, "new.png");
});
