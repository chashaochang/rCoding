import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import test from "node:test";
import { McpOauthCallbackProxy } from "./mcp-oauth-callback-proxy.js";

test("MCP OAuth 从授权 URL 登记 loopback 回调会话", () => {
  const proxy = new McpOauthCallbackProxy({
    createSessionId: () => "callback-session-1",
  });
  const result = proxy.registerAuthorizationUrl(
    "figma",
    authorizationUrl(
      "http://127.0.0.1:46015/callback/W2QUbtwYBOaR",
      "oauth-state-1",
    ),
  );

  assert.deepEqual(result, {
    callbackSessionId: "callback-session-1",
    manualCallbackRequired: true,
  });
  assert.throws(
    () =>
      proxy.registerAuthorizationUrl(
        "figma",
        authorizationUrl(
          "https://code.rcodex.org/callback/W2QUbtwYBOaR",
          "oauth-state-1",
        ),
      ),
    /只接受 Codex 本机回调地址/,
  );
  assert.throws(
    () =>
      proxy.registerAuthorizationUrl(
        "figma",
        authorizationUrl("http://127.0.0.1/callback/W2QUbtwYBOaR", ""),
      ),
    /缺少 state/,
  );
});

test("MCP OAuth 手动提交合法回调并固定转发目标", async () => {
  let receivedUrl = "";
  let receivedHeaders: http.IncomingHttpHeaders = {};
  const upstream = http.createServer((req, res) => {
    receivedUrl = req.url ?? "";
    receivedHeaders = req.headers;
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "x-internal-secret": "hidden",
    });
    res.end("授权完成");
  });
  const port = await listen(upstream);
  const proxy = new McpOauthCallbackProxy({
    createSessionId: () => "callback-session-2",
  });
  proxy.registerAuthorizationUrl(
    "figma",
    authorizationUrl(
      `http://127.0.0.1:${port}/callback/W2QUbtwYBOaR`,
      "oauth-state-2",
    ),
  );

  try {
    await proxy.submitCallback(
      "callback-session-2",
      `http://127.0.0.1:${port}/callback/W2QUbtwYBOaR?code=secret-code&state=oauth-state-2`,
    );

    assert.equal(
      receivedUrl,
      "/callback/W2QUbtwYBOaR?code=secret-code&state=oauth-state-2",
    );
    assert.equal(receivedHeaders.authorization, undefined);
    assert.equal(receivedHeaders.cookie, undefined);
    assert.equal(receivedHeaders.forwarded, undefined);
    assert.equal(receivedHeaders["x-forwarded-for"], undefined);
    await assert.rejects(
      proxy.submitCallback(
        "callback-session-2",
        `http://127.0.0.1:${port}/callback/W2QUbtwYBOaR?code=again&state=oauth-state-2`,
      ),
      /回调会话已失效/,
    );
  } finally {
    await close(upstream);
  }
});

test("MCP OAuth 手动回调拒绝替换主机端口路径和 state", async () => {
  const upstream = http.createServer((_req, res) => res.end("ok"));
  const port = await listen(upstream);
  const proxy = new McpOauthCallbackProxy({
    createSessionId: () => "callback-session-3",
  });
  const path = "/callback/W2QUbtwYBOaR";
  proxy.registerAuthorizationUrl(
    "figma",
    authorizationUrl(`http://127.0.0.1:${port}${path}`, "oauth-state-3"),
  );

  try {
    const invalidUrls = [
      `http://localhost:${port}${path}?code=a&state=oauth-state-3`,
      `http://127.0.0.1:${port + 1}${path}?code=a&state=oauth-state-3`,
      `http://127.0.0.1:${port}/callback/OTHER123?code=a&state=oauth-state-3`,
      `http://127.0.0.1:${port}${path}?code=a&state=wrong-state`,
      `http://127.0.0.1:${port}${path}?state=oauth-state-3`,
      `http://127.0.0.1:${port}${path}?code=a&state=oauth-state-3#fragment`,
    ];
    for (const value of invalidUrls) {
      await assert.rejects(
        proxy.submitCallback("callback-session-3", value),
      );
    }

    await proxy.submitCallback(
      "callback-session-3",
      `http://127.0.0.1:${port}${path}?error=access_denied&state=oauth-state-3`,
    );
  } finally {
    await close(upstream);
  }
});

test("MCP OAuth 同一服务器新授权替换旧回调会话", async () => {
  const proxy = new McpOauthCallbackProxy({
    createSessionId: (() => {
      let index = 0;
      return () => `callback-session-${++index}`;
    })(),
  });
  proxy.registerAuthorizationUrl(
    "figma",
    authorizationUrl("http://127.0.0.1:41001/callback/FIRST123", "state-1"),
  );
  proxy.registerAuthorizationUrl(
    "figma",
    authorizationUrl("http://127.0.0.1:41002/callback/SECOND12", "state-2"),
  );

  await assert.rejects(
    proxy.submitCallback(
      "callback-session-1",
      "http://127.0.0.1:41001/callback/FIRST123?code=a&state=state-1",
    ),
    /回调会话已失效/,
  );
});

test("MCP OAuth 回调会话执行过期和数量上限", async () => {
  let currentTime = 1_000;
  let sessionIndex = 0;
  const proxy = new McpOauthCallbackProxy({
    now: () => currentTime,
    ttlMs: 100,
    maxEntries: 2,
    createSessionId: () => `callback-session-${++sessionIndex}`,
  });
  proxy.registerAuthorizationUrl(
    "figma-a",
    authorizationUrl("http://127.0.0.1:41001/callback/CALLBACK01", "state-a"),
  );
  proxy.registerAuthorizationUrl(
    "figma-b",
    authorizationUrl("http://127.0.0.1:41002/callback/CALLBACK02", "state-b"),
  );
  assert.throws(
    () =>
      proxy.registerAuthorizationUrl(
        "figma-c",
        authorizationUrl(
          "http://127.0.0.1:41003/callback/CALLBACK03",
          "state-c",
        ),
      ),
    /授权请求过多/,
  );

  currentTime += 101;
  proxy.registerAuthorizationUrl(
    "figma-c",
    authorizationUrl("http://127.0.0.1:41003/callback/CALLBACK03", "state-c"),
  );
  await assert.rejects(
    proxy.submitCallback(
      "callback-session-1",
      "http://127.0.0.1:41001/callback/CALLBACK01?code=a&state=state-a",
    ),
    /回调会话已失效/,
  );
});

test("MCP OAuth 回调限制上游响应大小和处理时间", async () => {
  const largeUpstream = http.createServer((_req, res) => {
    res.end(Buffer.alloc(1025, 97));
  });
  const largePort = await listen(largeUpstream);
  const largeProxy = new McpOauthCallbackProxy({
    maxResponseBytes: 1024,
    createSessionId: () => "large-session",
  });
  largeProxy.registerAuthorizationUrl(
    "large",
    authorizationUrl(
      `http://127.0.0.1:${largePort}/callback/LARGEBODY1`,
      "large-state",
    ),
  );
  try {
    await assert.rejects(
      largeProxy.submitCallback(
        "large-session",
        `http://127.0.0.1:${largePort}/callback/LARGEBODY1?code=a&state=large-state`,
      ),
      /响应过大/,
    );
  } finally {
    await close(largeUpstream);
  }

  const slowUpstream = http.createServer(() => {
    // 保持连接不响应，验证有界超时。
  });
  const slowPort = await listen(slowUpstream);
  const slowProxy = new McpOauthCallbackProxy({
    timeoutMs: 20,
    createSessionId: () => "slow-session",
  });
  slowProxy.registerAuthorizationUrl(
    "slow",
    authorizationUrl(
      `http://127.0.0.1:${slowPort}/callback/TIMEOUT001`,
      "slow-state",
    ),
  );
  try {
    await assert.rejects(
      slowProxy.submitCallback(
        "slow-session",
        `http://127.0.0.1:${slowPort}/callback/TIMEOUT001?code=a&state=slow-state`,
      ),
      /处理超时/,
    );
  } finally {
    await close(slowUpstream);
  }
});

function authorizationUrl(redirectUri: string, state: string): string {
  const url = new URL("https://www.figma.com/oauth/mcp/authorize");
  url.searchParams.set("client_id", "client");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

async function listen(server: http.Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

async function close(server: http.Server): Promise<void> {
  if (!server.listening) return;
  server.close();
  await once(server, "close");
}


test("MCP OAuth 兼容当前 Codex 的 /callback 且仍校验完整路径与 state", async () => {
  const received: string[] = [];
  const upstream = http.createServer((req, res) => { received.push(req.url ?? ""); res.end("ok"); });
  const port = await listen(upstream);
  try {
    const proxy = new McpOauthCallbackProxy();
    const session = proxy.registerAuthorizationUrl("figma", authorizationUrl(`http://127.0.0.1:${port}/callback`, "state-current"));
    await assert.rejects(proxy.submitCallback(session.callbackSessionId, `http://127.0.0.1:${port}/callback/OTHER123?code=a&state=state-current`), /当前授权不一致/);
    await assert.rejects(proxy.submitCallback(session.callbackSessionId, `http://127.0.0.1:${port}/callback?code=a&state=other`), /state/);
    await proxy.submitCallback(session.callbackSessionId, `http://127.0.0.1:${port}/callback?code=a&state=state-current`);
    assert.deepEqual(received, ["/callback?code=a&state=state-current"]);
  } finally { await close(upstream); }
});

test("不同 Provider 的同名 MCP 授权不会互相替换，也不能交叉提交", async () => {
  let requests = 0;
  const upstream = http.createServer((_req, res) => { requests += 1; res.end("ok"); });
  const port = await listen(upstream);
  try {
    const proxy = new McpOauthCallbackProxy();
    const a = proxy.registerAuthorizationUrl("figma", authorizationUrl(`http://127.0.0.1:${port}/callback/CALLBACK1`, "state-a"), "provider-a");
    const b = proxy.registerAuthorizationUrl("figma", authorizationUrl(`http://127.0.0.1:${port}/callback/CALLBACK1`, "state-b"), "provider-b");
    const callback = (state: string) => `http://127.0.0.1:${port}/callback/CALLBACK1?code=a&state=${state}`;
    await assert.rejects(proxy.submitCallback(a.callbackSessionId, callback("state-a"), { scope: "provider-b" }), /当前来源/);
    assert.equal(requests, 0);
    const completions: string[] = [];
    await proxy.submitCallback(a.callbackSessionId, callback("state-a"), { scope: "provider-a", complete: async (name, forward) => { completions.push(name); await forward(); } });
    await proxy.submitCallback(b.callbackSessionId, callback("state-b"), { scope: "provider-b" });
    assert.equal(requests, 2);
    assert.deepEqual(completions, ["figma"]);
  } finally { await close(upstream); }
});
