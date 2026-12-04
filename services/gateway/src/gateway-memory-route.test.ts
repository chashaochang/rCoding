import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import { handleGatewayMemoryRoute } from "./gateway-memory-route.js";
import { JsonBodyReadError } from "./http-json-body.js";

async function fixture(run: (service: GatewayMemoryService) => Promise<void>) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-memory-route-"));
  const service = new GatewayMemoryService(new GatewayMemoryStore(path.join(directory, "memory.sqlite")), { list: () => [], get: () => undefined }, { delayMs: 600000 });
  try { await service.initialize(); await run(service); }
  finally { await service.close(); await fs.rm(directory, { recursive: true, force: true }); }
}
const route = (service: GatewayMemoryService, method: string, pathname: string, body: unknown = {}, authorized = true) =>
  handleGatewayMemoryRoute({ method, pathname, searchParams: new URLSearchParams(), authorized, readBody: async () => body }, service,
    { sessionExists: id => id === "synthetic-session", workspaceAllowed: value => value.startsWith("/synthetic/") });
const content = { kind: "resource", scope: "personal", subject: "测试构建机", text: "构建机用于打包应用。", aliases: ["测试机"],
  resource: { type: "server", name: "测试构建机", address: "192.0.2.10", credentialRef: "AGENTS.local.env 的 BUILD_CREDENTIAL" } };

test("管理接口认证、CRUD、版本冲突和遗忘连通真实SQLite", async () => fixture(async service => {
  assert.equal((await route(service, "GET", "/memory/entries", {}, false))?.status, 401);
  assert.equal((await route(service, "GET", "/memory/config"))?.status, 200);
  const created = await route(service, "POST", "/memory/entries", content);
  assert.equal(created?.status, 201);
  const entry = (created!.body as any).entry;
  const updated = await route(service, "PUT", `/memory/entries/${entry.id}`, { ...content, text: "已迁移构建目录。", version: 1 });
  assert.equal(updated?.status, 200);
  assert.equal((await route(service, "PUT", `/memory/entries/${entry.id}`, { ...content, version: 1 }))?.status, 409);
  assert.equal((await route(service, "DELETE", `/memory/entries/${entry.id}`, { version: 2 }))?.status, 200);
  assert.equal((await route(service, "GET", `/memory/entries/${entry.id}`))?.status, 404);
}));

test("星系接口校验鉴权与查询边界，只发送节点元数据", async () => fixture(async service => {
  assert.equal((await route(service,"GET","/memory/graph",{},false))?.status,401);
  await route(service,"POST","/memory/entries",content);
  const page = await route(service,"GET","/memory/graph");
  assert.equal(page?.status,200);
  assert.equal((page!.body as any).items[0].subject,content.subject);
  assert.doesNotMatch(JSON.stringify(page),/192\.0\.2\.10|credentialRef|"source":|"text":/);
  for (const query of ["kind=unknown","query="+"字".repeat(1001),"limit=201","offset=-1","offset=50001"]) {
    const response = await handleGatewayMemoryRoute({ method:"GET",pathname:"/memory/graph",searchParams:new URLSearchParams(query),authorized:true,readBody:async()=>({}) },service);
    assert.equal(response?.status,400,query);
  }
}));

test("项目目录和会话绑定受约束，目录冲突是明确错误", async () => fixture(async service => {
  assert.equal((await route(service, "POST", "/memory/projects", { name: "错误目录", workspacePaths: ["relative"] }))?.status, 400);
  assert.equal((await route(service, "POST", "/memory/projects", { name: "越界目录", workspacePaths: ["/other/work"] }))?.status, 400);
  const project = await route(service, "POST", "/memory/projects", { name: "项目甲", workspacePaths: ["/synthetic/work"] });
  assert.equal(project?.status, 201);
  assert.equal((await route(service, "POST", "/memory/projects", { name: "项目乙", workspacePaths: ["/synthetic/work"] }))?.status, 409);
  const id = (project!.body as any).project.id;
  assert.equal((await route(service, "PUT", "/memory/sessions/missing/project", { projectId: id }))?.status, 404);
  assert.equal((await route(service, "PUT", "/memory/sessions/synthetic-session/project", { projectId: id }))?.status, 200);
  assert.equal((await route(service, "GET", "/memory/sessions/synthetic-session/project"))?.body &&
    ((await route(service, "GET", "/memory/sessions/synthetic-session/project"))!.body as any).project.id, id);
}));

test("非法路径、JSON和超限正文准确返回客户端错误，不外泄异常内容", async () => fixture(async service => {
  assert.equal((await route(service, "GET", "/memory/entries/%ZZ"))?.status, 400);
  for (const [code, expected] of [["invalid_json_body", 400], ["request_body_too_large", 413]] as const) {
    const result = await handleGatewayMemoryRoute({ method: "POST", pathname: "/memory/entries", authorized: true,
      searchParams: new URLSearchParams(), readBody: async () => { throw new JsonBodyReadError(code); } }, service);
    assert.equal(result?.status, expected);
  }
  const secret = await route(service, "POST", "/memory/entries", { ...content, text: "password=fixture-secret" });
  assert.equal(secret?.status, 400);
  assert.doesNotMatch(JSON.stringify(secret), /fixture-secret/);
  service.store.getStats = async () => { throw new Error("sensitive fixture path"); };
  assert.doesNotMatch(JSON.stringify(await route(service, "GET", "/memory/stats")), /sensitive/);
}));

test("整理列表不返回源全文，Provider选项不返回密钥", async () => fixture(async service => {
  const config = await service.store.getSettings();
  const settings = await service.store.updateSettings({ mode: "manual", providerId: "fixture", model: "m" }, config.revision);
  await service.store.enqueueJob({ dedupeKey: "fixture", text: "合成资料原始全文，列表不能重复返回", source: {
    role: "document", eventId: "fixture", excerpt: "合成资料摘录", observedAt: new Date().toISOString() },
    projectId: null, reason: "import", policyRevision: settings.revision, providerId: "fixture", model: "m", reservedTokens: 100 });
  const jobs = await route(service, "GET", "/memory/jobs");
  assert.equal(jobs?.status, 200);
  assert.equal("text" in (jobs!.body as any).items[0], false);
  assert.match(JSON.stringify(jobs), /合成资料摘录/);
  assert.doesNotMatch(JSON.stringify(await route(service, "GET", "/memory/options")), /apiKey/);
}));

test("自动合批的整理列表只返回摘要，不返回捕获原文与内部键", async () => fixture(async service => {
  const config = await service.store.getSettings();
  const settings = await service.store.updateSettings({ mode: "automatic", providerId: "fixture", model: "m" }, config.revision);
  for (const index of [1, 2]) {
    const text = `仅用于自动合批的第${index}段完整用户原文`;
    const source = { role: "user" as const, eventId: `capture-${index}`, sessionId: "synthetic-session",
      turnId: `turn-${index}`, excerpt: `第${index}段摘要`, observedAt: new Date().toISOString() };
    await service.store.enqueueJob({ dedupeKey: `capture-${index}`, text, source, projectId: null,
      reason: "automatic", policyRevision: settings.revision, providerId: "fixture", model: "m", reservedTokens: 100,
      captureKey: "internal-capture-key", captureTurns: [{ text, source }], readyAt: new Date(Date.now() + 60000).toISOString() });
  }
  const jobs = await route(service, "GET", "/memory/jobs");
  assert.equal(jobs?.status, 200);
  assert.equal((jobs!.body as any).items.length, 1);
  const item = (jobs!.body as any).items[0];
  for (const key of ["text", "captureTurns", "captureKey"]) assert.equal(key in item, false, key);
  assert.match(JSON.stringify(jobs), /第1段摘要/);
  assert.doesNotMatch(JSON.stringify(jobs), /完整用户原文|internal-capture-key/);
}));
