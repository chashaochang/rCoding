import assert from "node:assert/strict";
import test from "node:test";
import { fetchRenderedDocument } from "./document-content.js";

test("fetchRenderedDocument 能把 HTML 提取成 Markdown", async () => {
  const document = await fetchRenderedDocument(
    "https://example.com/release.html",
    async () =>
      new Response(
        `
        <html>
          <head><title>1.1.12 更新说明</title></head>
          <body>
            <h1>版本说明</h1>
            <p>修复插话问题</p>
            <ul><li>优化规则详情</li></ul>
          </body>
        </html>
        `,
        {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
          },
        },
      ),
  );

  assert.equal(document.title, "1.1.12 更新说明");
  assert.match(document.markdown, /# 版本说明/);
  assert.match(document.markdown, /修复插话问题/);
  assert.match(document.markdown, /- 优化规则详情/);
});

test("fetchRenderedDocument 在远端返回 JSON 时给出错误", async () => {
  await assert.rejects(
    () =>
      fetchRenderedDocument(
        "https://example.com/release.html",
        async () =>
          new Response(JSON.stringify({ error: "not_found" }), {
            status: 200,
            headers: {
              "content-type": "application/json",
            },
          }),
      ),
    /不是可阅读文档/,
  );
});
