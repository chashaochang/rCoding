import assert from "node:assert/strict";
import test from "node:test";

import {
  MARKDOWN_LINK_TONE_COUNT,
  MAX_MARKDOWN_FAVICON_HOSTS,
  MarkdownLinkIconBudget,
  markdownExternalLinkView,
} from "./console-assets/console-markdown-link.js";
import {
  classifyMarkdownImageSource,
  rebaseMarkdownRelativeHref,
  safeMarkdownUrl,
} from "./console-assets/console-markdown-url.js";

test("Console 外部链接生成稳定站点展示", () => {
  const view = markdownExternalLinkView("https://www.openai.com/research?id=1");
  const sameHost = markdownExternalLinkView("https://www.openai.com/docs");

  assert.equal(view?.host, "openai.com");
  assert.equal(view?.faviconUrl, "https://www.openai.com/favicon.ico");
  assert.equal(view?.tone, sameHost?.tone);
  assert.ok(Number.isInteger(view?.tone));
  assert.ok((view?.tone ?? -1) >= 0);
  assert.ok((view?.tone ?? MARKDOWN_LINK_TONE_COUNT) < MARKDOWN_LINK_TONE_COUNT);
});

test("Console 只为安全的公开 HTTPS 域名加载 favicon", () => {
  assert.equal(markdownExternalLinkView("http://example.com/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://127.0.0.1/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://[::1]/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://localhost/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://gateway.local/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://intranet/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://user:pass@example.com/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("https://example.com:8443/docs")?.faviconUrl, "");
  assert.equal(markdownExternalLinkView("mailto:test@example.com"), null);
  assert.equal(markdownExternalLinkView("workspace://src/main.ts"), null);
});

test("Console favicon 预算只统计唯一域名并限制为 12 个", () => {
  const budget = new MarkdownLinkIconBudget();

  assert.equal(MAX_MARKDOWN_FAVICON_HOSTS, 12);
  for (let index = 0; index < MAX_MARKDOWN_FAVICON_HOSTS; index += 1) {
    const view = markdownExternalLinkView(`https://docs-${index}.example.com/page`, budget);
    assert.notEqual(view?.faviconUrl, "");
  }

  assert.notEqual(
    markdownExternalLinkView("https://docs-0.example.com/another", budget)?.faviconUrl,
    "",
  );
  assert.equal(
    markdownExternalLinkView("https://overflow.example.com/page", budget)?.faviconUrl,
    "",
  );
});

test("Console 外部链接拒绝无效地址并归一化 www 与尾点", () => {
  assert.equal(markdownExternalLinkView("not a url"), null);
  assert.equal(markdownExternalLinkView("javascript:alert(1)"), null);
  assert.equal(markdownExternalLinkView("https://www.Example.COM./docs")?.host, "example.com");
});

test("Console markdown 地址只放行同源相对路径与 http/https/mailto", () => {
  const origin = "https://gateway.example.com";
  assert.equal(safeMarkdownUrl("/api/files?x=1", origin), "/api/files?x=1");
  assert.equal(safeMarkdownUrl("https://openai.com/a", origin), "https://openai.com/a");
  assert.equal(safeMarkdownUrl("mailto:a@b.c", origin), "mailto:a@b.c");
  // 协议相对地址会跳到外站，必须拦截。
  assert.equal(safeMarkdownUrl("//evil.com/p.gif", origin), "");
  assert.equal(safeMarkdownUrl("/\\evil.com/p.gif", origin), "");
  assert.equal(safeMarkdownUrl("javascript:alert(1)", origin), "");
  assert.equal(safeMarkdownUrl("data:text/html,x", origin), "");
  assert.equal(safeMarkdownUrl("   ", origin), "");
});

test("Console Markdown 图片地址按加载方式分类，助手会话无工作区也能识别本地图片", () => {
  const origin = "https://gateway.example.com";
  const classify = (value: string) => classifyMarkdownImageSource(value, origin);
  // 生成图片写入的相对路径必须带认证读取，不能当作同源 URL 直接请求。
  assert.deepEqual(classify(".rcodex/generated-images/s1/a.png"), {
    kind: "session-path",
    value: ".rcodex/generated-images/s1/a.png",
  });
  assert.deepEqual(classify("./shots/%E5%9B%BE%201.png"), { kind: "session-path", value: "shots/图 1.png" });
  assert.deepEqual(classify("a.png"), { kind: "session-path", value: "a.png" });
  assert.deepEqual(classify("/home/me/project/a.png"), { kind: "session-href", value: "/home/me/project/a.png" });
  assert.deepEqual(classify("file:///tmp/a.png"), { kind: "session-href", value: "file:///tmp/a.png" });
  assert.deepEqual(classify("C:\\work\\a.png"), { kind: "session-href", value: "C:\\work\\a.png" });
  // 图片代理地址直接作 src 会缺少认证头，转成工作区路径再认证读取。
  assert.deepEqual(classify("/sessions/s1/images?path=out%2Fa.png"), { kind: "session-path", value: "out/a.png" });
  assert.deepEqual(classify("/console/sessions/s1/images?path=a.png"), { kind: "session-path", value: "a.png" });
  assert.deepEqual(
    classify("https://gateway.example.com/sessions/s1/images?path=a.png"),
    { kind: "session-path", value: "a.png" },
  );
  assert.deepEqual(classify("https://cdn.example.com/a.png"), { kind: "external", value: "https://cdn.example.com/a.png" });
  // 协议相对地址只对图片升级为 https，普通链接仍由 safeMarkdownUrl 拦截。
  assert.deepEqual(classify("//cdn.example.com/a.png"), { kind: "external", value: "https://cdn.example.com/a.png" });
  assert.equal(safeMarkdownUrl("//cdn.example.com/a.png", origin), "");
  assert.equal(classify("/\\evil.com/a.png").kind, "none");
  assert.equal(classify("javascript:alert(1)").kind, "none");
  assert.equal(classify("data:text/html,x").kind, "none");
  assert.equal(classify("#top").kind, "none");
  assert.equal(classify("  ").kind, "none");
});

test("文件阅读器里的 Markdown 相对链接以文件所在目录为基准", () => {
  assert.equal(rebaseMarkdownRelativeHref("images/a.png", "docs/guide"), "docs/guide/images/a.png");
  assert.equal(rebaseMarkdownRelativeHref("./b.md", "docs"), "docs/b.md");
  assert.equal(rebaseMarkdownRelativeHref("../README.md", "docs/guide"), "docs/README.md");
  assert.equal(rebaseMarkdownRelativeHref("../../../x.md", "docs"), "../../x.md");
  assert.equal(rebaseMarkdownRelativeHref("a.png", ""), "a.png");
  for (const href of ["https://example.com/a.png", "/abs/a.png", "#section", "?q=1", "C:\\a.png", "file:///a.md", "mailto:a@b.c"]) {
    assert.equal(rebaseMarkdownRelativeHref(href, "docs"), href);
  }
});
