import assert from "node:assert/strict";
import test from "node:test";
import { isSessionLocalFileHref, sessionLocalFileHref, sessionFileParams } from "./console-assets/console-file-link.js";
import { rebaseMarkdownRelativeHref } from "./console-assets/console-markdown-url.js";
import { sessionMarkdownImageProxyPath } from "./console-assets/console-markdown-image.js";

const workspace = "/data/project";
const origin = "https://code.rcodex.org";

test("独立 worktree 产物与同源误拼链接进入 Console 文件查看器", () => {
  for (const href of [
    "/data/worktrees/review/dist/前后对照.png",
    `${origin}/data/worktrees/review/dist/%E5%89%8D%E5%90%8E.png`,
    "file:///data/worktrees/review/docs/a%20b.md#L12",
    "docs/a%20b.md:12:3", "README.md", "./LICENSE",
  ]) assert.equal(isSessionLocalFileHref(href, workspace, origin), true, href);
});

test("文件链接分类保留网页与危险协议边界", () => {
  for (const href of [
    "https://example.org/data/worktrees/a.png", `${origin}/rcodex/releases/latest.html`,
    "/rcodex/deploy.html", "/console", `${origin}/console`, "#section", "?tab=1",
    "//evil.example/a.png", "/\\evil.example/a.png", "%2f%2fevil.example/a.png",
    "javascript:alert(1)", "data:text/html,x", "file://remote.example/a.png",
  ]) assert.equal(isSessionLocalFileHref(href, workspace, origin), false, href);
  assert.equal(isSessionLocalFileHref("/data/a.png", "", origin), false);
});

test("Windows 会话兼容同仓库不同路径及相对文件", () => {
  for (const href of ["C:\\worktrees\\review\\a.png", "src/main.ts:2", "README.md"])
    assert.equal(isSessionLocalFileHref(href, "C:\\work\\app", origin), true, href);
});

test("同源误拼链接去掉域名，worktree 文档相对链接和图片保留完整作用域", () => {
  assert.equal(sessionLocalFileHref(`${origin}/data/review/a%20b.md#L4`, workspace, origin), "/data/review/a%20b.md#L4");
  assert.equal(rebaseMarkdownRelativeHref("../a.png", "/data/review/docs"), "/data/review/a.png");
  assert.equal(rebaseMarkdownRelativeHref("a.md:12", "/data/review/docs"), "/data/review/docs/a.md:12");
  assert.equal(rebaseMarkdownRelativeHref("../a.png", "C:/review/docs"), "C:/review/a.png");
  assert.equal(sessionFileParams({ path: "a.png" }, "/data/review").get("worktreePath"), "/data/review");
  assert.equal(new URL(sessionMarkdownImageProxyPath("s1", "a.png", "/data/review"), origin).searchParams.get("worktreePath"), "/data/review");
});
