import type http from "node:http";

export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export class JsonBodyReadError extends Error {
  constructor(
    public readonly code: "invalid_json_body" | "request_body_too_large",
  ) {
    super(code);
    this.name = "JsonBodyReadError";
  }
}

/** 有界读取 JSON 请求体；错误中不携带正文，避免配置密钥进入日志。 */
export function readJsonBody(
  req: http.IncomingMessage,
  maxBytes = MAX_JSON_BODY_BYTES,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let receivedBytes = 0;
    let settled = false;

    req.on("data", (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, "utf8");
      receivedBytes += buffer.byteLength;
      if (receivedBytes > maxBytes) {
        settled = true;
        reject(new JsonBodyReadError("request_body_too_large"));
        return;
      }
      chunks.push(buffer);
    });

    req.on("end", () => {
      if (settled) {
        return;
      }
      settled = true;
      const body = Buffer.concat(chunks, receivedBytes).toString("utf8");
      if (body.trim().length === 0) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new JsonBodyReadError("invalid_json_body"));
      }
    });

    req.on("error", (error) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(error);
    });
  });
}
