import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { brotliCompress, gzip } from "node:zlib";
import { promisify } from "node:util";
import { ConsoleAssetEtagCache } from "./console-asset-encoding.js";
import { serveConsoleAsset } from "./console-static.js";

let server: http.Server;
let baseUrl = "";
const brotliCompressAsync = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

async function startAssetServer(assetsDir: string): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const etagCache = new ConsoleAssetEtagCache();
  const assetServer = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (await serveConsoleAsset(req, res, pathname, { assetsDir, etagCache })) {
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });
  await new Promise<void>((resolve) => {
    assetServer.listen(0, "127.0.0.1", resolve);
  });
  const address = assetServer.address();
  assert.ok(address && typeof address !== "string");
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => {
      assetServer.close((error) => error ? reject(error) : resolve());
    }),
  };
}

before(async () => {
  server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (await serveConsoleAsset(req, res, pathname)) {
        return;
      }
      res.writeHead(404);
      res.end();
    } catch (error) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(error instanceof Error ? error.message : String(error));
    }
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test("Console HTML 每次校验且普通资源保持短缓存", async () => {
  const htmlResponse = await fetch(`${baseUrl}/console/`);
  assert.equal(htmlResponse.status, 200);
  assert.equal(htmlResponse.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(htmlResponse.headers.get("cache-control"), "no-cache");
  const etag = htmlResponse.headers.get("etag");
  assert.ok(etag);
  await htmlResponse.arrayBuffer();

  // 未变化的 HTML 走 304，避免每次完整下载。
  const revalidated = await fetch(`${baseUrl}/console/`, { headers: { "If-None-Match": etag } });
  assert.equal(revalidated.status, 304);
  assert.equal(revalidated.headers.get("cache-control"), "no-cache");

  const cssResponse = await fetch(`${baseUrl}/console/console.css`);
  assert.equal(cssResponse.status, 200);
  assert.equal(cssResponse.headers.get("cache-control"), "public, max-age=300");
});

test("会话背景直接以 WebP 提供并保留实体缓存", async () => {
  const license = await fetch(`${baseUrl}/console/OpenClaw-background-LICENSE.txt`);
  assert.equal(license.status, 200);
  assert.match(await license.text(), /Copyright \(c\) 2026 OpenClaw Foundation/);
  for (const name of ["claw-light", "claw-dark"]) {
    const url = `${baseUrl}/console/${name}.webp`;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/webp");
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(8, 12).toString(), "WEBP");
    assert.equal((await fetch(url, { headers: { "If-None-Match": response.headers.get("etag")! } })).status, 304);
  }
});

test("Console 尾部斜杠重定向到可复用相对资源的规范地址", async () => {
  const response = await fetch(`${baseUrl}/console/`, {
    redirect: "manual",
  });
  assert.equal(response.status, 308);
  assert.equal(response.headers.get("location"), "/console");
});

test("Console vendor 字体使用正确 MIME 与长期 immutable 缓存", async () => {
  const cssResponse = await fetch(`${baseUrl}/console/vendor/inter-5.2.8/wght.css`);
  assert.equal(cssResponse.status, 200);
  assert.equal(cssResponse.headers.get("content-type"), "text/css; charset=utf-8");
  assert.equal(
    cssResponse.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );

  const fontResponse = await fetch(
    `${baseUrl}/console/vendor/inter-5.2.8/files/inter-latin-wght-normal.woff2`,
  );
  assert.equal(fontResponse.status, 200);
  assert.equal(fontResponse.headers.get("content-type"), "font/woff2");
  assert.equal(
    fontResponse.headers.get("cache-control"),
    "public, max-age=31536000, immutable",
  );
  assert.ok(Number(fontResponse.headers.get("content-length")) > 20_000);
});

test("Console 代码阅读器 ESM bundle 使用 JavaScript MIME", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-console-module-"));
  await fs.mkdir(path.join(tempDir, "vendor"));
  await fs.writeFile(path.join(tempDir, "vendor/test-module.mjs"), "export const ready = true;\n");
  const testServer = await startAssetServer(tempDir);

  try {
    const response = await fetch(`${testServer.baseUrl}/console/vendor/test-module.mjs`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "public, max-age=31536000, immutable");
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Console 静态资源协商 Brotli、gzip 与 identity 实体", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-console-static-"));
  const content = Buffer.from("console static payload\n".repeat(1_000));
  const assetPath = path.join(tempDir, "app.js");
  await fs.writeFile(assetPath, content);
  await fs.writeFile(`${assetPath}.br`, await brotliCompressAsync(content));
  await fs.writeFile(`${assetPath}.gz`, await gzipAsync(content));
  const testServer = await startAssetServer(tempDir);

  try {
    const brotliStats = await fs.stat(`${assetPath}.br`);
    const brotliResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "gzip, br" },
    });
    assert.equal(brotliResponse.status, 200);
    assert.equal(brotliResponse.headers.get("content-encoding"), "br");
    assert.equal(brotliResponse.headers.get("vary"), "Accept-Encoding");
    assert.equal(Number(brotliResponse.headers.get("content-length")), brotliStats.size);
    assert.equal(brotliResponse.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.ok(brotliResponse.headers.get("etag"));

    const gzipResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    assert.equal(gzipResponse.headers.get("content-encoding"), "gzip");
    assert.notEqual(gzipResponse.headers.get("etag"), brotliResponse.headers.get("etag"));

    const identityResponse = await fetch(`${testServer.baseUrl}/console/app.js`, {
      headers: { "Accept-Encoding": "identity" },
    });
    assert.equal(identityResponse.headers.get("content-encoding"), null);
    assert.equal(Number(identityResponse.headers.get("content-length")), content.length);
    assert.notEqual(identityResponse.headers.get("etag"), brotliResponse.headers.get("etag"));
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Console 条件请求返回 304，HEAD 只返回实体元数据", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-console-cache-"));
  const content = Buffer.from("cacheable payload\n".repeat(1_000));
  const assetPath = path.join(tempDir, "app.css");
  await fs.writeFile(assetPath, content);
  await fs.writeFile(`${assetPath}.br`, await brotliCompressAsync(content));
  const testServer = await startAssetServer(tempDir);

  try {
    const initial = await fetch(`${testServer.baseUrl}/console/app.css`, {
      headers: { "Accept-Encoding": "br" },
    });
    const etag = initial.headers.get("etag");
    assert.ok(etag);

    const cached = await fetch(`${testServer.baseUrl}/console/app.css`, {
      headers: {
        "Accept-Encoding": "br",
        "If-None-Match": etag,
      },
    });
    assert.equal(cached.status, 304);
    assert.equal(await cached.text(), "");
    assert.equal(cached.headers.get("content-length"), null);
    assert.equal(cached.headers.get("etag"), etag);

    const head = await fetch(`${testServer.baseUrl}/console/app.css`, {
      method: "HEAD",
      headers: { "Accept-Encoding": "br" },
    });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal(head.headers.get("content-encoding"), "br");
    assert.equal(Number(head.headers.get("content-length")), (await fs.stat(`${assetPath}.br`)).size);
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Console 压缩旁路文件不能通过 URL 直接访问", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-console-sidecar-"));
  const assetPath = path.join(tempDir, "app.js");
  await fs.writeFile(assetPath, "export const ready = true;\n");
  await fs.writeFile(`${assetPath}.br`, "private-sidecar");
  const testServer = await startAssetServer(tempDir);

  try {
    const response = await fetch(`${testServer.baseUrl}/console/app.js.br`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error, "console_asset_not_found");
  } finally {
    await testServer.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("Gateway 协议声明 DeepSeek Harness Agent Preset 查询路由", async () => {
  const source = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(source, /\/providers\/:id\/agent-presets/);
  assert.match(source, /deepseekHarnessClient\.listAgentPresets\(provider\)/);
});

test("Gateway 协议声明 Provider 独立额度路由并保留旧额度接口", async () => {
  const source = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(source, /"\/providers\/:id\/usage"/);
  assert.match(source, /resolveProviderUsageRequest\(/);
  assert.match(source, /pathname === "\/provider\/usage"/);
  assert.match(source, /legacyProviderUsageService\.getSnapshot\(forceRefresh\)/);
});

test("Gateway 接入受保护的统一扩展中心路由并保留 Codex 兼容接口", async () => {
  const source = await fs.readFile(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(source, /"\/extensions"/);
  assert.match(source, /handleExtensionCenterRoute\(/);
  assert.match(source, /EXTENSION_CENTER_HTTP_ROUTES/);
  assert.match(source, /"\/codex\/extensions\/skills"/);
});

test("Gateway 兼容接口仍有当前 App 与 Console 消费者", async () => {
  const gatewaySource = await fs.readFile(
    new URL("./index.ts", import.meta.url),
    "utf8",
  );
  const appApiSource = await fs.readFile(
    new URL("../../../apps/mobile/lib/services/gateway_api.dart", import.meta.url),
    "utf8",
  );
  const consoleProviderSource = await fs.readFile(
    new URL("./console-assets/console-api-provider.js", import.meta.url),
    "utf8",
  );
  const consoleExtensionSource = await fs.readFile(
    new URL("./console-assets/console-extensions.js", import.meta.url),
    "utf8",
  );

  for (const route of [
    "/codex/provider-config",
    "/claude-code/config",
    "/codex/extensions/skills",
    "/codex/memory",
    "/codex/account-usage",
  ]) {
    assert.ok(
      gatewaySource.includes(route),
      `Gateway 缺少仍被当前客户端使用的兼容入口：${route}`,
    );
    assert.ok(
      appApiSource.includes(route),
      `App 已不再使用兼容入口，需重新评估是否可以删除：${route}`,
    );
  }

  assert.match(consoleProviderSource, /requestJson\("\/codex\/provider-config"\)/);
  assert.match(consoleProviderSource, /requestJson\("\/claude-code\/config"\)/);
  assert.match(consoleExtensionSource, /\/codex\/extensions\/skills/);
});
