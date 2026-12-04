/** 本机功能预览：复用现有认证和授权根，Git 新接口在此进程执行，其余请求代理原 Gateway。
 * 运行前加载持久 gateway.env；不启动模型进程、不复制或写入会话存储。
 * node --import tsx scripts/preview-console-git.mjs
 */
import http from "node:http";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { loadGatewayConfig } from "../src/config.ts";
import { isAuthorizedRequest } from "../src/auth.ts";
import { normalizeAllowedFilesystemRoots } from "../src/workspace-path.ts";
import { FilesystemRootsStore } from "../src/filesystem-roots-store.ts";
import { WorkspaceGitStatusService } from "../src/workspace-git-status.ts";
import { WorkspaceGitHistoryService } from "../src/workspace-git-history.ts";
import { WorkspaceGitBrowserService } from "../src/workspace-git-browser.ts";
import { handleWorkspaceGitRoute, handleWorkspaceGitHistoryRoute } from "../src/workspace-git-route.ts";
import { handleWorkspaceGitBrowserRoute } from "../src/workspace-git-browser-route.ts";
import { readJsonBody } from "../src/http-json-body.ts";
import { serveConsoleAsset } from "../src/console-static.ts";

if (!process.env.GATEWAY_AUTH_TOKEN?.trim()) throw new Error("请先加载持久 Gateway 配置，预览服务不生成新凭据。");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const config = loadGatewayConfig();
const roots = normalizeAllowedFilesystemRoots(config.allowedFilesystemRoots);
await new FilesystemRootsStore(path.resolve(config.dataDir, "filesystem-roots.json"), roots).load();
const status = new WorkspaceGitStatusService(roots), history = new WorkspaceGitHistoryService(roots);
const browser = new WorkspaceGitBrowserService(roots, () => status.invalidate());
const upstream = Number(process.env.GIT_PREVIEW_UPSTREAM_PORT || 8787);
const port = Number(process.env.GIT_PREVIEW_PORT || 8788);
if (upstream === port || !Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("预览端口无效");
const json = (res, code, body) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(body)); };
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/console" || url.pathname.startsWith("/console/")) {
      const assetsDir = path.join(root, url.pathname.startsWith("/console/vendor/") ? "dist/console-assets" : "src/console-assets");
      await serveConsoleAsset(req, res, url.pathname, { assetsDir }); return;
    }
    if (url.pathname.startsWith("/filesystem/workspace/git-")) {
      const input = { method: req.method || "GET", pathname: url.pathname, searchParams: url.searchParams,
        authorized: isAuthorizedRequest(req, config), readBody: () => readJsonBody(req, 8192) };
      const result = await handleWorkspaceGitRoute(input, status) || await handleWorkspaceGitHistoryRoute(input, history)
        || await handleWorkspaceGitBrowserRoute(input, browser);
      if (result) return json(res, result.statusCode, result.body);
      return json(res, 404, { error: "not_found" });
    }
    const proxy = http.request({ host: "127.0.0.1", port: upstream, method: req.method, path: req.url,
      headers: { ...req.headers, host: `127.0.0.1:${upstream}` } }, response => {
      res.writeHead(response.statusCode || 502, response.headers); response.pipe(res);
    });
    proxy.on("error", () => { if (!res.headersSent) json(res, 502, { error: "upstream_unavailable" }); else res.destroy(); });
    req.on("aborted", () => proxy.destroy()); req.pipe(proxy);
  } catch { if (!res.headersSent) json(res, 500, { error: "preview_failed" }); else res.destroy(); }
});
server.on("upgrade", (req, socket, head) => {
  const proxy = http.request({ host: "127.0.0.1", port: upstream, path: req.url,
    headers: { ...req.headers, host: `127.0.0.1:${upstream}` } });
  proxy.on("upgrade", (response, upstreamSocket, upstreamHead) => {
    socket.write(`HTTP/1.1 ${response.statusCode} ${response.statusMessage}\r\n`
      + Object.entries(response.headers).map(([key, value]) => `${key}: ${value}\r\n`).join("") + "\r\n");
    if (head.length) upstreamSocket.write(head); if (upstreamHead.length) socket.write(upstreamHead);
    socket.pipe(upstreamSocket).pipe(socket);
    socket.on("error", () => upstreamSocket.destroy()); upstreamSocket.on("error", () => socket.destroy());
  });
  proxy.on("response", () => socket.destroy()); proxy.on("error", () => socket.destroy()); proxy.end();
});
server.listen(port, "0.0.0.0", async () => {
  await fs.writeFile("/tmp/rcoding-git-preview.pid", String(process.pid));
  console.info(`Git 预览已启动：${port}，原 Gateway：${upstream}`);
});
