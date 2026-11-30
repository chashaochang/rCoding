import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";

interface SteerObservation {
  event: "received" | "response_finished" | "response_closed" | "accepted_after_disconnect";
  requestId: string;
  sessionId: string;
  accepted: boolean;
  statusCode?: number;
  durationMs: number;
}

/** 只观测插话响应边界，不记录正文、附件、原始请求头或鉴权信息。 */
export function observeSessionSteerResponse(
  response: ServerResponse,
  sessionId: string,
  report: (entry: SteerObservation) => void = (entry) => {
    console.info("[session-steer]", JSON.stringify(entry));
  },
): { markAccepted(): void } {
  const requestId = randomUUID();
  const startedAt = performance.now();
  let accepted = false;
  let closedBeforeFinish = false;
  const emit = (event: SteerObservation["event"]) => {
    try {
      report({
        event,
        requestId,
        sessionId,
        accepted,
        statusCode: response.headersSent ? response.statusCode : undefined,
        durationMs: Math.round(performance.now() - startedAt),
      });
    } catch {
      // 诊断失败不能改变已接收插话的业务结果。
    }
  };
  response.setHeader("X-Rcodex-Request-Id", requestId);
  emit("received");
  response.once("finish", () => emit("response_finished"));
  response.once("close", () => {
    if (!response.writableFinished) {
      closedBeforeFinish = true;
      emit("response_closed");
    }
  });
  return {
    markAccepted() {
      if (accepted) return;
      accepted = true;
      // 手机超时断开后 SDK 仍可能确认接收，保留这条边界以排查偶发误报。
      if (closedBeforeFinish) emit("accepted_after_disconnect");
    },
  };
}
