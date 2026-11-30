import assert from "node:assert/strict";
import test from "node:test";
import { handleAntigravityAccountRoute } from "./antigravity-account-route.js";

function createDeps(overrides: {
  providers?: Record<string, { type: string; enabled?: boolean }>;
  accountService?: Partial<{
    getStatus: (forceRefresh?: boolean) => Promise<{ installed: boolean; loggedIn: boolean; version?: string }>;
    startLogin: () => Promise<{ loginId: string; verificationUrl: string; expiresAt: string }>;
    submitLoginCode: (loginId: string, code: string, accountLabel?: string) => Promise<{ ok: true; loggedIn: true }>;
    setAccountLabel: (label: string) => string | undefined;
    cancelLogin: (loginId?: string) => Promise<void>;
    logout: () => Promise<void>;
  }>;
} = {}) {
  const providers = overrides.providers ?? {
    agy: { type: "antigravity", enabled: true },
    disabled: { type: "antigravity", enabled: false },
    codex: { type: "codex", enabled: true },
  };
  return {
    getProvider: (id: string) => providers[id],
    accountService: {
      getStatus: async () => ({ installed: true, loggedIn: false, version: "1.5.20" }),
      startLogin: async () => ({
        loginId: "login-1",
        verificationUrl: "https://accounts.google.com/o/oauth2/auth?state=1",
        expiresAt: "2026-11-30T08:30:00.000Z",
      }),
      submitLoginCode: async () => ({ ok: true as const, loggedIn: true as const }),
      setAccountLabel: (label: string) => label.trim() || undefined,
      cancelLogin: async () => {},
      logout: async () => {},
      ...overrides.accountService,
    },
  };
}

test("Antigravity 账号路由校验 Provider 类型、启用状态与完整授权动作", async () => {
  const calls: string[] = [];
  const deps = createDeps({
    accountService: {
      getStatus: async (forceRefresh) => {
        calls.push(`status:${Boolean(forceRefresh)}`);
        return { installed: true, loggedIn: true, version: "1.5.20" };
      },
      startLogin: async () => {
        calls.push("login");
        return {
          loginId: "login-1",
          verificationUrl: "https://accounts.google.com/o/oauth2/auth?state=abc",
          expiresAt: "2026-11-30T08:30:00.000Z",
        };
      },
      submitLoginCode: async (loginId, code) => {
        calls.push(`submit:${loginId}:${code}`);
        return { ok: true, loggedIn: true };
      },
      cancelLogin: async (loginId) => {
        calls.push(`cancel:${loginId ?? ""}`);
      },
      logout: async () => {
        calls.push("logout");
      },
    },
  });

  // 不匹配路径返回 undefined。
  assert.equal(await handleAntigravityAccountRoute({ method: "GET", pathname: "/providers/agy" }, deps), undefined);

  // 缺失、类型不匹配、停用均明确拒绝。
  assert.equal((await handleAntigravityAccountRoute({ method: "GET", pathname: "/providers/unknown/antigravity-account" }, deps))?.statusCode, 404);
  assert.equal((await handleAntigravityAccountRoute({ method: "GET", pathname: "/providers/codex/antigravity-account" }, deps))?.statusCode, 400);
  assert.equal((await handleAntigravityAccountRoute({ method: "POST", pathname: "/providers/disabled/antigravity-account/login" }, deps))?.statusCode, 409);

  // GET 状态（含 refresh=1）。
  const status = await handleAntigravityAccountRoute({
    method: "GET",
    pathname: "/providers/agy/antigravity-account",
    searchParams: new URLSearchParams("refresh=1"),
  }, deps);
  assert.equal(status?.statusCode, 200);
  assert.deepEqual(status?.body, { installed: true, loggedIn: true, version: "1.5.20" });

  // POST login / submit / cancel / logout。
  const login = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/login",
  }, deps);
  assert.equal(login?.statusCode, 200);
  assert.equal(login?.body.loginId, "login-1");

  const invalidSubmit = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/submit",
    readBody: async () => ({ loginId: "login-1", code: "   " }),
  }, deps);
  assert.equal(invalidSubmit?.statusCode, 400);

  const submitted = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/submit",
    readBody: async () => ({ loginId: "login-1", code: "my-code" }),
  }, deps);
  assert.equal(submitted?.statusCode, 200);
  assert.deepEqual(submitted?.body, { ok: true, loggedIn: true });

  const cancelled = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/cancel",
    readBody: async () => ({ loginId: "login-1" }),
  }, deps);
  assert.equal(cancelled?.statusCode, 200);

  const labelSaved = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/label",
    readBody: async () => ({ accountLabel: "个人 Pro" }),
  }, deps);
  assert.equal(labelSaved?.statusCode, 200);
  assert.deepEqual(labelSaved?.body, { ok: true, accountLabel: "个人 Pro" });

  const loggedOut = await handleAntigravityAccountRoute({
    method: "POST",
    pathname: "/providers/agy/antigravity-account/logout",
  }, deps);
  assert.equal(loggedOut?.statusCode, 200);

  assert.deepEqual(calls, [
    "status:true",
    "login",
    "submit:login-1:my-code",
    "cancel:login-1",
    "logout",
  ]);
});

test("Antigravity 账号路由正确映射忙、未安装、超时与无效授权码错误", async () => {
  const busy = await handleAntigravityAccountRoute(
    { method: "POST", pathname: "/providers/agy/antigravity-account/login" },
    createDeps({ accountService: { startLogin: async () => { throw new Error("antigravity_runtime_busy"); } } }),
  );
  assert.equal(busy?.statusCode, 409);
  assert.equal(busy?.body.error, "antigravity_runtime_busy");

  const missing = await handleAntigravityAccountRoute(
    { method: "POST", pathname: "/providers/agy/antigravity-account/login" },
    createDeps({ accountService: { startLogin: async () => { throw new Error("antigravity_not_installed"); } } }),
  );
  assert.equal(missing?.statusCode, 503);
  assert.equal(missing?.body.error, "antigravity_not_installed");

  const timeout = await handleAntigravityAccountRoute(
    { method: "POST", pathname: "/providers/agy/antigravity-account/login" },
    createDeps({ accountService: { startLogin: async () => { throw new Error("antigravity_login_start_timeout"); } } }),
  );
  assert.equal(timeout?.statusCode, 504);
  assert.equal(timeout?.body.error, "antigravity_account_timeout");
});
