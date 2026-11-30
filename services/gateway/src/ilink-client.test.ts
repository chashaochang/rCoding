import assert from "node:assert/strict";
import test from "node:test";
import {
  IlinkClient,
  ILINK_BASE_URL,
  type IlinkCredentials,
} from "./ilink-client.js";

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("获取二维码并轮询确认凭据", async () => {
  const urls: string[] = [];
  const responses = [
    jsonResponse({
      qrcode: "qr-token",
      qrcode_img_content: "https://weixin.qq.com/qr/qr-token",
    }),
    jsonResponse({
      status: "confirmed",
      ilink_bot_id: "bot-1",
      bot_token: "token-1",
      baseurl: ILINK_BASE_URL,
      ilink_user_id: "wxid-user",
    }),
  ];
  const client = new IlinkClient({
    fetch: async (url) => {
      urls.push(String(url));
      return responses.shift()!;
    },
  });

  const qr = await client.createQrCode();
  const status = await client.getQrStatus(qr.qrCode, qr.baseUrl);

  assert.match(urls[0] ?? "", /get_bot_qrcode\?bot_type=3/);
  assert.match(urls[1] ?? "", /get_qrcode_status\?qrcode=qr-token/);
  assert.equal(qr.scanContent, "https://weixin.qq.com/qr/qr-token");
  assert.equal("imageUrl" in qr, false);
  assert.equal(status.status, "confirmed");
  assert.equal(status.credentials?.accountId, "bot-1");
  assert.equal(status.credentials?.token, "token-1");
});

test("getupdates 只返回同步游标和发送所需 context token", async () => {
  let requestBody: Record<string, unknown> | undefined;
  const client = new IlinkClient({
    fetch: async (_url, init) => {
      requestBody = JSON.parse(String(init?.body));
      return jsonResponse({
        ret: 0,
        get_updates_buf: "cursor-next",
        msgs: [
          {
            from_user_id: "wxid-user",
            context_token: "context-1",
            item_list: [{ type: 1, text_item: { text: "不要进入 Agent" } }],
          },
        ],
      });
    },
  });

  const result = await client.getUpdates({
    accountId: "bot-1",
    token: "token-1",
    baseUrl: ILINK_BASE_URL,
  }, "cursor-current");

  assert.equal(requestBody?.get_updates_buf, "cursor-current");
  assert.deepEqual(result.contextTokens, { "wxid-user": "context-1" });
  assert.equal(result.syncCursor, "cursor-next");
  assert.equal("messages" in result, false);
});

test("发送文本包含 context token 和稳定 client_id", async () => {
  const bodies: Record<string, unknown>[] = [];
  const client = new IlinkClient({
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return jsonResponse({ ret: 0 });
    },
  });
  const credentials: IlinkCredentials = {
    accountId: "bot-1",
    token: "token-1",
    baseUrl: ILINK_BASE_URL,
  };

  const result = await client.sendText({
    credentials,
    recipientId: "wxid-user",
    text: "新闻摘要",
    contextToken: "context-1",
    clientId: "stable-client-id",
  });

  assert.equal(result.success, true);
  const message = bodies[0]?.msg as Record<string, unknown>;
  assert.equal(message.to_user_id, "wxid-user");
  assert.equal(message.context_token, "context-1");
  assert.equal(message.client_id, "stable-client-id");
});

test("区分 iLink 会话失效和频率限制", async () => {
  const responses = [
    jsonResponse({ ret: -14, errcode: -14, errmsg: "expired" }),
    jsonResponse({ ret: -2, errcode: -2, errmsg: "frequency limit" }),
    jsonResponse({ ret: -2, errcode: -2, errmsg: "unknown error" }),
  ];
  const client = new IlinkClient({ fetch: async () => responses.shift()! });
  const input = {
    credentials: {
      accountId: "bot-1",
      token: "token-1",
      baseUrl: ILINK_BASE_URL,
    },
    recipientId: "wxid-user",
    text: "摘要",
    clientId: "client-id",
  };

  const expired = await client.sendText(input);
  const limited = await client.sendText(input);
  const stale = await client.sendText(input);

  assert.deepEqual(expired, {
    success: false,
    errorCode: "ilink_session_expired",
    retryable: false,
    upstreamCode: -14,
  });
  assert.deepEqual(limited, {
    success: false,
    errorCode: "ilink_rate_limited",
    retryable: true,
    upstreamCode: -2,
  });
  assert.equal(stale.errorCode, "ilink_send_failed");
  assert.equal(stale.retryable, true);
});

test("拒绝非微信 HTTPS baseUrl", async () => {
  const client = new IlinkClient({ fetch: async () => jsonResponse({ ret: 0 }) });

  await assert.rejects(
    () => client.sendText({
      credentials: {
        accountId: "bot-1",
        token: "token-1",
        baseUrl: "http://127.0.0.1:9999",
      },
      recipientId: "wxid-user",
      text: "摘要",
      clientId: "client-id",
    }),
    /ilink_base_url_invalid/,
  );
});
