import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";

type AsyncRequestHandler = (req: IncomingMessage, res: ServerResponse) => void | Promise<void>;

/** 在单个请求边界捕获异常，避免 async listener 的拒绝导致整个服务退出。 */
export function isolateHttpRequest(
  handler: AsyncRequestHandler,
  report: (error: unknown, req: IncomingMessage) => void,
): RequestListener {
  return (req, res) => {
    void Promise.resolve().then(() => handler(req, res)).catch((error: unknown) => {
      // 日志本身失败也不能再次生成未处理的 Promise 拒绝。
      try { report(error, req); } catch { /* 保留请求级隔离边界。 */ }
      if (res.destroyed || res.writableEnded) return;
      if (res.headersSent) {
        // 已开始流式响应时不能追加 JSON，否则会污染文件或协议正文。
        res.destroy();
        return;
      }
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "internal_server_error", message: "请求处理失败，请稍后重试。" }));
    });
  };
}
