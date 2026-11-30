import http from "node:http";
import https from "node:https";
import { normalizeGatewayRelayUrl } from "./config.js";

const REQUEST_TIMEOUT_MS = 10_000;

/** 由 Relay WebSocket 地址推导上报地址（wss://host/... -> https://host/relay/reports）。 */
export function deriveUsageReportUrl(relayUrl: string): string {
  const normalized = new URL(normalizeGatewayRelayUrl(relayUrl));
  normalized.protocol = normalized.protocol === "wss:" ? "https:" : "http:";
  normalized.pathname = "/relay/reports";
  normalized.search = "";
  return normalized.toString();
}

/** 发送一次上报，只返回状态码；响应体不读取内容，失败由调用方直接放弃。 */
export function postUsageReport(url: string, payload: unknown): Promise<number> {
  const target = new URL(url);
  const body = Buffer.from(JSON.stringify(payload));
  const requester = target.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const request = requester.request(target, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": String(body.length),
        accept: "application/json",
      },
    }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode ?? 0));
      response.on("error", reject);
    });
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error("usage_report_timeout"));
    });
    request.on("error", reject);
    request.end(body);
  });
}
