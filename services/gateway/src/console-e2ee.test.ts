import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import test from "node:test";
import {
  computeE2eeSafetyNumber,
  generateE2eeIdentityKeyPair,
  RelayE2eeError,
  RelayE2eeSessionManager,
} from "./relay-e2ee.js";
// @ts-expect-error 纯浏览器 ES 模块位于 console-assets 目录
import {
  computeSafetyNumber,
  createConsoleE2eeTransport,
  extractRelayGatewayId,
} from "./console-assets/console-e2ee.js";

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

test("Console E2EE 在局域网直连模式下完全透明透传", async () => {
  assert.equal(extractRelayGatewayId(""), "");
  assert.equal(extractRelayGatewayId("/gw-0123456789abcdef"), "gw-0123456789abcdef");

  const calls: string[] = [];
  const transport = createConsoleE2eeTransport({
    basePath: "",
    cryptoImpl: webcrypto,
    storage: createMemoryStorage(),
    fetchImpl: async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });
  assert.equal(transport.enabled, false);
  const res = await transport.fetch("/console-api/overview");
  assert.equal(res.status, 200);
  assert.deepEqual(calls, ["/console-api/overview"]);
});

test("Console E2EE 与 Gateway RelayE2eeSessionManager 完成加密 RPC、过期重握手与密钥变更拦截", async () => {
  const gatewayId = "gw-0123456789abcdef";
  const basePath = `/${gatewayId}`;
  const identity1 = generateE2eeIdentityKeyPair();
  let manager = new RelayE2eeSessionManager({ gatewayId, identity: identity1 });

  const expectedSafety = computeE2eeSafetyNumber(gatewayId, identity1.publicKeyRawBase64Url);
  assert.equal(
    await computeSafetyNumber(gatewayId, identity1.publicKeyRawBase64Url, webcrypto),
    expectedSafety,
  );

  const wireRequests: Array<{ url: string; bodyText: string }> = [];
  const fakeFetch = async (url: string, init: RequestInit = {}) => {
    const bodyText = typeof init.body === "string" ? init.body : "";
    wireRequests.push({ url, bodyText });
    if (url === `${basePath}/e2ee/handshake`) {
      const result = manager.handleHandshake(JSON.parse(bodyText));
      return new Response(JSON.stringify(result), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url === `${basePath}/e2ee/rpc`) {
      try {
        const { session, plaintext } = manager.decryptRpcRequest(JSON.parse(bodyText));
        const innerReq = JSON.parse(plaintext.toString("utf8"));
        const innerRes = {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          bodyBase64: Buffer.from(JSON.stringify({
            echoPath: innerReq.path,
            echoAuth: innerReq.headers.authorization,
            echoBody: Buffer.from(innerReq.bodyBase64 || "", "base64").toString("utf8"),
          }), "utf8").toString("base64"),
        };
        const envelope = manager.encryptRpcResponse(
          session,
          Buffer.from(JSON.stringify(innerRes), "utf8"),
        );
        return new Response(JSON.stringify(envelope), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      } catch (error) {
        if (error instanceof RelayE2eeError) {
          return new Response(
            JSON.stringify({ error: error.code, message: error.message }),
            { status: error.statusCode, headers: { "content-type": "application/json" } },
          );
        }
        throw error;
      }
    }
    return new Response("not found", { status: 404 });
  };

  const storage = createMemoryStorage();
  let verifyCalls = 0;
  let mismatchCalls = 0;

  const transport = createConsoleE2eeTransport({
    basePath,
    cryptoImpl: webcrypto,
    storage,
    fetchImpl: fakeFetch,
    onVerifySafetyNumber: async ({ safetyNumber }: { safetyNumber: string }) => {
      verifyCalls += 1;
      assert.equal(safetyNumber, expectedSafety);
      return true;
    },
    onKeyMismatch: async () => {
      mismatchCalls += 1;
      return false;
    },
  });

  // 1. 首次请求触发安全码确认并加密传输
  const res1 = await transport.fetch(`${basePath}/console-api/overview?tab=live`, {
    method: "POST",
    headers: { Authorization: "Bearer console-secret-token" },
    body: JSON.stringify({ prompt: "secret-code-prompt" }),
  });
  assert.equal(verifyCalls, 1);
  assert.equal(res1.status, 200);
  assert.deepEqual(await res1.json(), {
    echoPath: "/console-api/overview?tab=live",
    echoAuth: "Bearer console-secret-token",
    echoBody: JSON.stringify({ prompt: "secret-code-prompt" }),
  });

  // 验证明文路径、Token 和内容绝不出现在线缆上
  const wireDump = wireRequests.map((item) => `${item.url} ${item.bodyText}`).join("\n");
  assert.equal(wireDump.includes("console-secret-token"), false);
  assert.equal(wireDump.includes("secret-code-prompt"), false);
  assert.equal(wireDump.includes("/console-api/overview"), false);

  // 2. 服务端会话失效时客户端自动重握手并透明重试一次（已 pin 公钥，不再弹窗确认）
  manager.clear();
  const res2 = await transport.fetch(`${basePath}/sessions`, { method: "GET" });
  assert.equal(res2.status, 200);
  assert.equal(verifyCalls, 1);

  // 3. Gateway 身份公钥突变（模拟中间人替换）必须硬拦截
  const identity2 = generateE2eeIdentityKeyPair();
  manager = new RelayE2eeSessionManager({ gatewayId, identity: identity2 });
  await assert.rejects(
    () => transport.fetch(`${basePath}/sessions`, { method: "GET" }),
    (error: unknown) => (error as { code?: string })?.code === "E2EE_KEY_MISMATCH",
  );
  assert.equal(mismatchCalls, 1);
});
