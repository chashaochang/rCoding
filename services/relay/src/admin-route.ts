import fs from "node:fs/promises";
import type http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isAdminAuthorized } from "./admin-auth.js";
import {
  parseAnalyticsRange,
  type RelayAnalyticsQuery,
} from "./analytics-query.js";
import type { RelayConfig } from "./config.js";
import type { GatewayConnectionRegistry } from "./connection-registry.js";
import { resolveEnrollmentSourceAddress } from "./enrollment-route.js";
import type { RelayRouter } from "./relay-router.js";
import type { RelayRegistryStore } from "./registry-store.js";
import { parseUsageRange, type RelayUsageQuery } from "./usage-query.js";

const assetsDirectory = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "admin-assets",
);

const adminAssets = new Map<string, [fileName: string, contentType: string]>([
  ["/admin", ["index.html", "text/html; charset=utf-8"]],
  ["/admin/", ["index.html", "text/html; charset=utf-8"]],
  ["/admin/login", ["login.html", "text/html; charset=utf-8"]],
  ["/admin/login/", ["login.html", "text/html; charset=utf-8"]],
  ["/admin/admin.js", ["admin.js", "text/javascript; charset=utf-8"]],
  ["/admin/admin-charts.js", ["admin-charts.js", "text/javascript; charset=utf-8"]],
  ["/admin/admin-format.js", ["admin-format.js", "text/javascript; charset=utf-8"]],
  ["/admin/admin-theme.js", ["admin-theme.js", "text/javascript; charset=utf-8"]],
  ["/admin/admin-usage.js", ["admin-usage.js", "text/javascript; charset=utf-8"]],
  ["/admin/login.js", ["login.js", "text/javascript; charset=utf-8"]],
  ["/admin/admin.css", ["admin.css", "text/css; charset=utf-8"]],
  ["/admin/icon.png", ["icon.png", "image/png"]],
  ["/admin/fonts/inter-latin.woff2", ["fonts/inter-latin-wght-normal.woff2", "font/woff2"]],
  ["/admin/fonts/inter-latin-ext.woff2", ["fonts/inter-latin-ext-wght-normal.woff2", "font/woff2"]],
]);

// 管理台页面统一的安全响应头：禁止被嵌入 iframe、禁止 MIME 嗅探、不外泄 Referer，
// CSP 只允许同源脚本/样式/接口，降低 XSS 后窃取管理令牌的风险。
const ADMIN_SECURITY_HEADERS: Record<string, string> = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

/** 管理令牌连续校验失败的限流：每个来源窗口内最多失败次数，超出后直接 429。 */
const ADMIN_AUTH_MAX_FAILURES = 10;
const ADMIN_AUTH_FAILURE_WINDOW_MS = 15 * 60 * 1_000;
const ADMIN_AUTH_MAX_TRACKED_SOURCES = 1_000;

export class AdminAuthFailureLimiter {
  private readonly failures = new Map<string, { count: number; expiresAt: number }>();

  constructor(
    private readonly maxFailures = ADMIN_AUTH_MAX_FAILURES,
    private readonly windowMs = ADMIN_AUTH_FAILURE_WINDOW_MS,
    private readonly maxSources = ADMIN_AUTH_MAX_TRACKED_SOURCES,
  ) {}

  isBlocked(source: string, now = Date.now()): boolean {
    const entry = this.failures.get(source);
    if (!entry) {
      return false;
    }
    if (entry.expiresAt <= now) {
      this.failures.delete(source);
      return false;
    }
    return entry.count >= this.maxFailures;
  }

  recordFailure(source: string, now = Date.now()): void {
    const entry = this.failures.get(source);
    if (entry && entry.expiresAt > now) {
      entry.count += 1;
      return;
    }
    this.failures.delete(source);
    if (this.failures.size >= this.maxSources) {
      for (const [key, value] of this.failures) {
        if (value.expiresAt <= now) {
          this.failures.delete(key);
        }
      }
      // 仍然满时淘汰最早记录的来源，保证内存有上限。
      if (this.failures.size >= this.maxSources) {
        const oldest = this.failures.keys().next().value;
        if (oldest !== undefined) {
          this.failures.delete(oldest);
        }
      }
    }
    this.failures.set(source, { count: 1, expiresAt: now + this.windowMs });
  }

  /** 认证成功后清除该来源的失败计数。 */
  reset(source: string): void {
    this.failures.delete(source);
  }
}

export function createAdminRoute(options: {
  config: RelayConfig;
  store: RelayRegistryStore;
  connections: GatewayConnectionRegistry;
  router: RelayRouter;
  analyticsQuery: RelayAnalyticsQuery;
  usageQuery?: Pick<RelayUsageQuery, "get">;
  startedAt: Date;
  authFailureLimiter?: AdminAuthFailureLimiter;
}): (request: http.IncomingMessage, response: http.ServerResponse) => Promise<boolean> {
  const authFailureLimiter = options.authFailureLimiter ?? new AdminAuthFailureLimiter();
  return async (request, response) => {
    const url = new URL(request.url ?? "/", "http://relay.local");
    const asset = request.method === "GET" ? adminAssets.get(url.pathname) : undefined;
    if (asset) {
      await serveAsset(response, asset[0], asset[1]);
      return true;
    }
    if (!url.pathname.startsWith("/admin/api/")) {
      return false;
    }
    const source = resolveEnrollmentSourceAddress(
      request.socket.remoteAddress,
      request.headers["x-forwarded-for"],
    );
    if (authFailureLimiter.isBlocked(source)) {
      response.setHeader("retry-after", String(Math.ceil(ADMIN_AUTH_FAILURE_WINDOW_MS / 1_000)));
      writeJson(response, 429, { error: "admin_rate_limited" });
      return true;
    }
    if (!isAdminAuthorized(request, options.config.adminToken)) {
      authFailureLimiter.recordFailure(source);
      await delay(150);
      writeJson(response, 401, { error: "admin_unauthorized" });
      return true;
    }
    authFailureLimiter.reset(source);

    if (request.method === "GET" && url.pathname === "/admin/api/summary") {
      writeJson(response, 200, {
        startedAt: options.startedAt.toISOString(),
        uptimeSeconds: Math.max(0, Math.floor((Date.now() - options.startedAt.getTime()) / 1000)),
        registeredGateways: options.store.list().length,
        onlineGateways: options.connections.size,
        appWebSockets: options.router.streamCount,
        inFlightRequests: options.router.pendingRequestCount,
        limits: options.config.publicSummary,
      });
      return true;
    }

    if (request.method === "GET" && url.pathname === "/admin/api/analytics") {
      const range = parseAnalyticsRange(url.searchParams.get("range") ?? "24h");
      if (!range) {
        writeJson(response, 400, { error: "relay_analytics_range_invalid" });
        return true;
      }
      try {
        const analytics = await options.analyticsQuery.get(range.range, {
          onlineGateways: options.connections.size,
          appWebSockets: options.router.streamCount,
          inFlightRequests: options.router.pendingRequestCount,
        });
        writeJson(response, 200, analytics);
      } catch (error) {
        console.error(
          "[relay] PostgreSQL 趋势查询失败:",
          error instanceof Error ? error.message : String(error),
        );
        writeJson(response, 503, { error: "relay_analytics_unavailable" });
      }
      return true;
    }

    if (request.method === "GET" && url.pathname === "/admin/api/usage") {
      const range = parseUsageRange(url.searchParams.get("range") ?? "30d");
      if (!range || !options.usageQuery) {
        writeJson(response, 400, { error: "relay_usage_range_invalid" });
        return true;
      }
      try {
        writeJson(response, 200, await options.usageQuery.get(range));
      } catch (error) {
        console.error(
          "[relay] 使用统计查询失败:",
          error instanceof Error ? error.message : String(error),
        );
        writeJson(response, 503, { error: "relay_usage_unavailable" });
      }
      return true;
    }

    if (request.method === "GET" && url.pathname === "/admin/api/gateways") {
      const online = new Map(
        options.connections.list().map((item) => [item.gatewayId, item]),
      );
      writeJson(response, 200, {
        gateways: options.store.list().slice(0, 100).map((gateway) => ({
          ...gateway,
          connection: online.get(gateway.id) ?? null,
        })),
      });
      return true;
    }

    if (url.pathname === "/admin/api/gateways") {
      writeJson(response, 405, { error: "method_not_allowed" });
      return true;
    }

    const action = url.pathname.match(
      /^\/admin\/api\/gateways\/([a-z0-9-]+)\/(disable|enable|disconnect)$/,
    );
    if (request.method === "POST" && action) {
      const [, gatewayId, command] = action;
      if (command === "disconnect") {
        writeJson(response, 200, {
          ok: options.connections.disconnect(gatewayId!, "admin_disconnect"),
        });
        return true;
      }
      const updated = await options.store.setDisabled(
        gatewayId!,
        command === "disable",
      );
      if (!updated) {
        writeJson(response, 404, { error: "relay_gateway_not_found" });
        return true;
      }
      if (command === "disable") {
        options.connections.disconnect(gatewayId!, "gateway_disabled");
      }
      writeJson(response, 200, { gateway: updated });
      return true;
    }

    writeJson(response, 404, { error: "not_found" });
    return true;
  };
}

async function serveAsset(
  response: http.ServerResponse,
  fileName: string,
  contentType: string,
): Promise<void> {
  try {
    const content = await fs.readFile(path.join(assetsDirectory, fileName));
    response.statusCode = 200;
    response.setHeader("content-type", contentType);
    // 字体和图标不含敏感信息，允许缓存一天；页面和脚本保持 no-store 便于发版即时生效。
    response.setHeader(
      "cache-control",
      contentType.startsWith("font/") || contentType.startsWith("image/")
        ? "public, max-age=86400"
        : "no-store",
    );
    for (const [name, value] of Object.entries(ADMIN_SECURITY_HEADERS)) {
      response.setHeader(name, value);
    }
    response.end(content);
  } catch {
    writeJson(response, 404, { error: "asset_not_found" });
  }
}

function writeJson(
  response: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const serialized = Buffer.from(JSON.stringify(body));
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("content-length", String(serialized.length));
  response.setHeader("cache-control", "no-store");
  response.setHeader("x-content-type-options", "nosniff");
  response.end(serialized);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
