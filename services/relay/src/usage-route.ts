import type http from "node:http";
import { RelayEnrollmentRateLimiter } from "./enrollment-rate-limiter.js";
import { resolveEnrollmentSourceAddress } from "./enrollment-route.js";
import {
  hashIdentifier,
  parseUsageReport,
  USAGE_REPORT_MAX_BODY_BYTES,
  UsageReportError,
} from "./usage-report.js";
import type { RelayUsageStore } from "./usage-store.js";

export interface UsageRouteLimiters {
  /** 按来源地址：每小时上限，防止单一来源刷数据。 */
  source: RelayEnrollmentRateLimiter;
  /** 按安装：每天上限，正常 Gateway 每天只报 1 次，留出重启余量。 */
  installation: RelayEnrollmentRateLimiter;
}

export function createDefaultUsageLimiters(): UsageRouteLimiters {
  return {
    source: new RelayEnrollmentRateLimiter(60, 20_000),
    installation: new RelayEnrollmentRateLimiter(10, 50_000, 24 * 60 * 60 * 1_000),
  };
}

export function createUsageRoute(options: {
  store: Pick<RelayUsageStore, "record">;
  limiters?: UsageRouteLimiters;
}): (request: http.IncomingMessage, response: http.ServerResponse) => Promise<boolean> {
  const limiters = options.limiters ?? createDefaultUsageLimiters();
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://relay.local");
    if (url.pathname !== "/relay/reports") {
      return false;
    }
    if (request.method !== "POST") {
      writeJson(response, 405, { error: "method_not_allowed" });
      return true;
    }
    const contentType = String(request.headers["content-type"] ?? "")
      .split(";", 1)[0]
      ?.trim()
      .toLowerCase();
    if (contentType !== "application/json") {
      writeJson(response, 415, { error: "usage_report_content_type_invalid" });
      return true;
    }
    const source = resolveEnrollmentSourceAddress(
      request.socket.remoteAddress,
      request.headers["x-forwarded-for"],
    );
    if (!limiters.source.consume(source)) {
      writeJson(response, 429, { error: "usage_report_rate_limited" });
      return true;
    }
    try {
      const body = await readJsonBody(request);
      const report = parseUsageReport(body);
      if (!limiters.installation.consume(hashIdentifier(report.installationId))) {
        writeJson(response, 429, { error: "usage_report_rate_limited" });
        return true;
      }
      await options.store.record(report);
      writeJson(response, 202, { ok: true });
    } catch (error) {
      if (error instanceof UsageReportError) {
        writeJson(
          response,
          error.code === "usage_report_identity_conflict"
            ? 409
            : error.code === "usage_report_too_large" ? 413 : 400,
          { error: error.code },
        );
        return true;
      }
      console.error(
        "[relay] 使用统计写入失败:",
        error instanceof Error ? error.message : String(error),
      );
      writeJson(response, 503, { error: "usage_report_unavailable" });
    }
    return true;
  };
}

async function readJsonBody(request: http.IncomingMessage): Promise<unknown> {
  const declared = Number(request.headers["content-length"] ?? 0);
  if (Number.isFinite(declared) && declared > USAGE_REPORT_MAX_BODY_BYTES) {
    throw new UsageReportError("usage_report_too_large");
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > USAGE_REPORT_MAX_BODY_BYTES) {
      throw new UsageReportError("usage_report_too_large");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks, total).toString("utf8"));
  } catch {
    throw new UsageReportError("usage_report_invalid");
  }
}

function writeJson(response: http.ServerResponse, statusCode: number, body: unknown): void {
  const serialized = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(serialized.length));
  response.setHeader("cache-control", "no-store");
  response.end(serialized);
}
