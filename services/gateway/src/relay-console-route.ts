import {
  GatewayRelayControlError,
  type GatewayRelayControlStatus,
} from "./relay-controller.js";

interface GatewayRelayConsoleController {
  getStatus(): GatewayRelayControlStatus;
  setEnabled(enabled: boolean): Promise<GatewayRelayControlStatus>;
}

export async function handleGatewayRelayConsoleRoute(input: {
  method: string;
  pathname: string;
  body: unknown;
  controller: GatewayRelayConsoleController;
}): Promise<{ statusCode: number; body: unknown } | undefined> {
  if (input.pathname !== "/console-api/relay") {
    return undefined;
  }
  if (input.method === "GET") {
    return { statusCode: 200, body: input.controller.getStatus() };
  }
  if (input.method !== "POST") {
    return {
      statusCode: 405,
      body: { error: "method_not_allowed", message: "当前操作不受支持。" },
    };
  }
  if (
    !input.body
    || typeof input.body !== "object"
    || Array.isArray(input.body)
    || typeof (input.body as Record<string, unknown>).enabled !== "boolean"
  ) {
    return {
      statusCode: 400,
      body: {
        error: "gateway_relay_enabled_required",
        message: "需要选择开启或关闭远程访问。",
      },
    };
  }
  try {
    return {
      statusCode: 200,
      body: await input.controller.setEnabled(
        (input.body as Record<string, unknown>).enabled as boolean,
      ),
    };
  } catch (error) {
    if (
      error instanceof GatewayRelayControlError
      && error.code === "gateway_relay_not_configured"
    ) {
      return {
        statusCode: 409,
        body: {
          error: error.code,
          message: "尚未配置远程访问服务地址。",
        },
      };
    }
    throw error;
  }
}
