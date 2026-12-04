import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { AntigravityAccountService, extractAntigravityLoginUrl } from "./antigravity-account-service.js";
import { AntigravityRuntimeClient } from "./antigravity-runtime-client.js";
import { AntigravityRuntimeInstaller } from "./antigravity-runtime-installer.js";
import type { PlatformSpawn } from "./platform-command.js";

function createFakeChild() {
  const child = new EventEmitter() as ChildProcess & {
    stdin: PassThrough;
    stdout: PassThrough;
    stderr: PassThrough;
    killedSignals: string[];
    written: string;
  };
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.killedSignals = [];
  child.written = "";
  child.stdin.on("data", (chunk: Buffer | string) => {
    child.written += chunk.toString("utf8");
  });
  Object.defineProperty(child, "exitCode", { value: null, writable: true });
  Object.defineProperty(child, "signalCode", { value: null, writable: true });
  child.kill = ((signal?: NodeJS.Signals | number) => {
    child.killedSignals.push(String(signal ?? "SIGTERM"));
    Object.defineProperty(child, "signalCode", { value: "SIGKILL", writable: true });
    child.emit("exit", null, "SIGKILL");
    return true;
  }) as ChildProcess["kill"];
  return child;
}

test("extractAntigravityLoginUrl 仅接受 https://accounts.google.com 链接", () => {
  assert.equal(
    extractAntigravityLoginUrl("Open:\n  https://accounts.google.com/o/oauth2/auth?client_id=abc&state=123\nPaste:"),
    "https://accounts.google.com/o/oauth2/auth?client_id=abc&state=123",
  );
  assert.equal(extractAntigravityLoginUrl("Open https://evil.example.com/auth"), undefined);
  assert.equal(extractAntigravityLoginUrl("Open http://accounts.google.com/auth"), undefined);
});

test("AntigravityAccountService 支持拉起登录、提交授权码、重置缓存以及登出", async () => {
  let activeTurn = false;
  let loggedIn = false;
  let probeCount = 0;
  let resetCount = 0;
  let quotaClearCount = 0;
  const authEvents: string[] = [];
  const children: ReturnType<typeof createFakeChild>[] = [];

  const spawn: PlatformSpawn = () => {
    const child = createFakeChild();
    children.push(child);
    queueMicrotask(() => {
      child.stdout.write(
        "Open this link in a browser to log in with Google:\n\n"
        + "  https://accounts.google.com/o/oauth2/auth?client_id=test&state=xyz\n\n"
        + "Then paste the authorization code:\n",
      );
    });
    child.stdin.on("end", () => {
      const code = child.written.trim();
      if (code === "valid-auth-code") {
        loggedIn = true;
        Object.defineProperty(child, "exitCode", { value: 0, writable: true });
        child.emit("exit", 0, null);
      } else {
        child.stderr.write("oauth token exchange failed: invalid_grant\n");
        Object.defineProperty(child, "exitCode", { value: 1, writable: true });
        child.emit("exit", 1, null);
      }
    });
    return child;
  };

  let nowMs = 1_000_000;
  const service = new AntigravityAccountService({
    installer: {
      getStatus: async () => ({ installed: true, executable: "/usr/local/bin/agy", version: "1.5.20" }),
      clearQuotaCache: () => { quotaClearCount += 1; },
    },
    runtimeClient: {
      hasActiveTurn: () => activeTurn,
      probeAuthStatus: async () => {
        probeCount += 1;
        return { loggedIn, version: "1.5.20" };
      },
      logout: async () => {
        loggedIn = false;
      },
      resetAuthState: () => { resetCount += 1; },
    },
    spawn,
    now: () => nowMs,
    onAuthChanged: (event) => { authEvents.push(event); },
  });

  // 状态探测走缓存，forceRefresh 可绕过。
  const initial = await service.getStatus();
  assert.deepEqual(initial, { installed: true, loggedIn: false, version: "1.5.20" });
  await service.getStatus();
  assert.equal(probeCount, 1);
  await service.getStatus(true);
  assert.equal(probeCount, 2);

  // 任务进行中禁止发起登录或登出。
  activeTurn = true;
  await assert.rejects(() => service.startLogin(), /antigravity_runtime_busy/);
  await assert.rejects(() => service.logout(), /antigravity_runtime_busy/);
  activeTurn = false;

  // 发起登录并在状态接口中暴露 pendingLogin。
  const login = await service.startLogin();
  assert.equal(login.verificationUrl, "https://accounts.google.com/o/oauth2/auth?client_id=test&state=xyz");
  const withPending = await service.getStatus();
  assert.equal(withPending.pendingLogin?.loginId, login.loginId);

  // 错误授权码返回明确错误并清理登录会话。
  await assert.rejects(() => service.submitLoginCode(login.loginId, "bad-code"), /antigravity_login_code_invalid/);
  assert.equal((await service.getStatus()).pendingLogin, undefined);

  // 重新发起登录并提交有效授权码，触发状态与额度缓存重置。
  const second = await service.startLogin();
  const submitted = await service.submitLoginCode(second.loginId, "valid-auth-code");
  assert.deepEqual(submitted, { ok: true, loggedIn: true });
  assert.equal(resetCount, 1);
  assert.equal(quotaClearCount, 1);
  assert.deepEqual(authEvents, ["login"]);

  const afterLogin = await service.getStatus();
  assert.equal(afterLogin.loggedIn, true);
  assert.equal(afterLogin.pendingLogin, undefined);

  // 登出后清理缓存并触发 logout 回调。
  await service.logout();
  assert.equal(quotaClearCount, 2);
  assert.deepEqual(authEvents, ["login", "logout"]);
  assert.equal((await service.getStatus()).loggedIn, false);

  // 取消登录和优雅关停都会安全清理子进程。
  const third = await service.startLogin();
  await service.cancelLogin(third.loginId);
  assert.equal((await service.getStatus()).pendingLogin, undefined);
  assert.ok(children[2].killedSignals.length > 0);

  nowMs += 60_000;
  service.shutdown();
});

test("AntigravityAccountService 拒绝多行注入输入与未安装状态", async () => {
  let installed = false;
  const service = new AntigravityAccountService({
    installer: {
      getStatus: async () => ({ installed }),
      clearQuotaCache: () => {},
    },
    runtimeClient: {
      hasActiveTurn: () => false,
      probeAuthStatus: async () => ({ loggedIn: false }),
      logout: async () => {},
      resetAuthState: () => {},
    },
  });

  const status = await service.getStatus();
  assert.deepEqual(status, { installed: false, loggedIn: false });
  await assert.rejects(() => service.startLogin(), /antigravity_not_installed/);

  installed = true;
  await assert.rejects(() => service.submitLoginCode("missing-id", "code\nextra"), /antigravity_login_session_expired/);
  service.shutdown();
});

test("AntigravityRuntimeClient.probeAuthStatus/logout 与 AntigravityRuntimeInstaller.clearQuotaCache 协同工作", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "rcoding-agy-auth-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const stateFile = path.join(dir, "state.json");
  writeFileSync(stateFile, JSON.stringify({ loggedIn: true, logouts: 0 }), "utf8");
  const scriptPath = path.join(dir, "fake-agy.mjs");
  writeFileSync(
    scriptPath,
    `
import { readFileSync, writeFileSync } from "node:fs";
import readline from "node:readline";
const stateFile = ${JSON.stringify(stateFile)};
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  if (req.method === "initialize") {
    process.stdout.write(JSON.stringify({
      jsonrpc: "2.0",
      id: req.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "Fake Agy", version: "1.5.20" },
        agentCapabilities: { sessionCapabilities: { close: {} }, auth: { logout: {} } },
      },
    }) + "\\n");
  } else if (req.method === "session/new") {
    if (!state.loggedIn) {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32000, message: "Authentication required" },
      }) + "\\n");
    } else {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        result: {
          sessionId: "sess-1",
          configOptions: [],
          _meta: { antigravity: { tier: { name: "Google AI Pro", id: "g1-pro-tier" } } },
        },
      }) + "\\n");
    }
  } else if (req.method === "session/close") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: {} }) + "\\n");
  } else if (req.method === "logout") {
    state.loggedIn = false;
    state.logouts += 1;
    writeFileSync(stateFile, JSON.stringify(state), "utf8");
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: req.id, result: {} }) + "\\n");
  }
});
`,
    "utf8",
  );

  const runtime = new AntigravityRuntimeClient({
    cwd: dir,
    command: "agy",
    spawn: (_cmd, _args, options) => nodeSpawn(process.execPath, [scriptPath], options),
  });
  t.after(() => runtime.shutdown());

  const first = await runtime.probeAuthStatus();
  assert.deepEqual(first, { loggedIn: true, version: "1.5.20", tierName: "Google AI Pro" });
  assert.deepEqual(runtime.getCachedAccountTier(), { name: "Google AI Pro", id: "g1-pro-tier" });

  // 账号备注支持持久化并在登出后清空，同时在额度汇总中零阻塞读取。
  const metadataFilePath = path.join(dir, "account-meta.json");
  const installer = new AntigravityRuntimeInstaller({
    env: { RCODING_ANTIGRAVITY_COMMAND: scriptPath },
    probeQuota: async () => {
      quotaCalls += 1;
      return { groups: [], fetchedAt: "2026-11-30T08:00:00.000Z" };
    },
  });
  let quotaCalls = 0;
  const accountService = new AntigravityAccountService({
    installer,
    runtimeClient: runtime,
    metadataFilePath,
  });
  assert.equal(accountService.setAccountLabel("  个人 Pro 号  "), "个人 Pro 号");
  assert.throws(() => accountService.setAccountLabel("line1\nline2"), /antigravity_account_label_invalid/);
  assert.deepEqual(accountService.getCachedAccountInfo(), {
    tierName: "Google AI Pro",
    accountLabel: "个人 Pro 号",
  });

  // 重建服务可从磁盘恢复备注。
  const reloadedService = new AntigravityAccountService({
    installer,
    runtimeClient: runtime,
    metadataFilePath,
  });
  assert.equal(reloadedService.getCachedAccountInfo().accountLabel, "个人 Pro 号");

  await reloadedService.logout();
  assert.deepEqual(reloadedService.getCachedAccountInfo(), {});
  assert.equal(runtime.getCachedAccountTier(), undefined);

  const second = await runtime.probeAuthStatus();
  assert.deepEqual(second, { loggedIn: false, version: "1.5.20" });

  await installer.getQuota(false);
  await installer.getQuota(false);
  assert.equal(quotaCalls, 1);
  installer.clearQuotaCache();
  await installer.getQuota(false);
  assert.equal(quotaCalls, 2);
});
