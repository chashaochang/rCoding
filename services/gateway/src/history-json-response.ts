import type { IncomingMessage, ServerResponse } from "node:http";
import { gzip } from "node:zlib";
import { promisify } from "node:util";

const compress = promisify(gzip);
let activeCompressions = 0;

export function acceptsGzip(value: string | undefined): boolean {
  let wildcard = 0;
  let explicit: number | undefined;
  for (const part of (value ?? "").split(",")) {
    const [encoding, ...parameters] = part.trim().toLowerCase().split(";");
    const q = parameters.find((parameter) => parameter.trim().startsWith("q="));
    const quality = q ? Number(q.trim().slice(2)) : 1;
    const normalized = Number.isFinite(quality) && quality >= 0 && quality <= 1 ? quality : 0;
    if (encoding === "gzip") explicit = normalized;
    if (encoding === "*") wildcard = normalized;
  }
  return (explicit ?? wildcard) > 0;
}

/** 仅用于已鉴权的历史成功响应；压缩任务有并发和体积上限，不阻塞事件循环。 */
export async function writeCompressedHistoryJson(req: IncomingMessage, res: ServerResponse, payload: unknown): Promise<void> {
  const body = Buffer.from(JSON.stringify(payload));
  let output = body;
  let compressed = false;
  if (body.length >= 4096 && body.length <= 8 * 1024 * 1024 && activeCompressions < 4 && acceptsGzip(req.headers["accept-encoding"])) {
    activeCompressions += 1;
    try {
      const candidate = await compress(body, { level: 1 });
      if (candidate.length < body.length) { output = candidate; compressed = true; }
    } catch {
      // 压缩失败仍返回完整原文，不能让性能优化影响历史可读性。
    } finally { activeCompressions -= 1; }
  }
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(200, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "private, no-store",
    "Vary": "Accept-Encoding",
    "Content-Length": output.length,
    ...(compressed ? { "Content-Encoding": "gzip" } : {}),
  });
  res.end(output);
}
