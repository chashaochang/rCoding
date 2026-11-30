import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { JsonBodyReadError, readJsonBody } from "./http-json-body.js";

function requestWithBody(body: string): PassThrough {
  const request = new PassThrough();
  process.nextTick(() => request.end(body));
  return request;
}

test("JSON 请求体读取支持空正文与合法对象", async () => {
  assert.deepEqual(await readJsonBody(requestWithBody("") as never), {});
  assert.deepEqual(
    await readJsonBody(requestWithBody('{"enabled":true}') as never),
    { enabled: true },
  );
});

test("JSON 请求体错误不携带原始正文并限制输入规模", async () => {
  const secretBody = '{"apiKey":"secret-value"';
  await assert.rejects(
    readJsonBody(requestWithBody(secretBody) as never),
    (error: unknown) => {
      assert.equal(error instanceof JsonBodyReadError, true);
      assert.equal((error as JsonBodyReadError).code, "invalid_json_body");
      assert.doesNotMatch((error as Error).message, /secret-value/);
      return true;
    },
  );
  await assert.rejects(
    readJsonBody(requestWithBody("123456789") as never, 8),
    (error: unknown) => {
      assert.equal(
        (error as JsonBodyReadError).code,
        "request_body_too_large",
      );
      return true;
    },
  );
});
