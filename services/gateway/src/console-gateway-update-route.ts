import type {
  GatewayUpdateCoordinator,
  GatewayUpdateStatus,
} from "./gateway-update-coordinator.js";

interface GatewayUpdateRouteResponse {
  statusCode: number;
  body: {
    status?: GatewayUpdateStatus;
    error?: string;
    message?: string;
  };
}

export async function handleConsoleGatewayUpdateRoute(input: {
  method: string;
  pathname: string;
  coordinator: Pick<
    GatewayUpdateCoordinator,
    "getStatus" | "startDownload" | "startRestart"
  >;
}): Promise<GatewayUpdateRouteResponse | null> {
  if (input.pathname === "/console-api/gateway-update" && input.method === "GET") {
    return {
      statusCode: 200,
      body: { status: input.coordinator.getStatus() },
    };
  }

  if (
    input.pathname === "/console-api/gateway-update/download"
    && input.method === "POST"
  ) {
    const status = input.coordinator.startDownload();
    return status.supported === false
      ? { statusCode: 409, body: { status, error: "gateway_update_unsupported", message: status.unsupportedReason } }
      : { statusCode: 202, body: { status } };
  }

  if (
    input.pathname === "/console-api/gateway-update/restart"
    && input.method === "POST"
  ) {
    try {
      return {
        statusCode: 202,
        body: { status: await input.coordinator.startRestart() },
      };
    } catch {
      const status = input.coordinator.getStatus();
      if (status.phase === "failed" && status.errorMessage) {
        return {
          statusCode: 500,
          body: {
            status,
            error: "gateway_update_restart_failed",
            message: status.errorMessage,
          },
        };
      }
      return {
        statusCode: 409,
        body: {
          error: "gateway_update_not_ready",
          message: "Gateway 尚未完成下载，请稍后重试。",
        },
      };
    }
  }

  return null;
}
