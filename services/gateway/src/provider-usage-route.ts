import {
  ProviderUsageNotFoundError,
  type ProviderUsageSnapshot,
} from "./provider-usage.js";

export interface ProviderUsageRouteService {
  getSnapshot(
    providerId: string,
    forceRefresh?: boolean,
  ): Promise<ProviderUsageSnapshot>;
}

export interface ProviderUsageRouteResult {
  status: number;
  body: unknown;
}

interface ProviderUsageRouteRequest {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  service: ProviderUsageRouteService;
}

export async function resolveProviderUsageRequest(
  request: ProviderUsageRouteRequest,
): Promise<ProviderUsageRouteResult | undefined> {
  if (request.method !== "GET") {
    return undefined;
  }
  const match = request.pathname.match(/^\/providers\/([^/]+)\/usage$/);
  if (!match) {
    return undefined;
  }

  let providerId: string;
  try {
    providerId = decodeURIComponent(match[1]!);
  } catch {
    return {
      status: 400,
      body: {
        error: "invalid_provider_id",
        message: "Provider ID 无效",
      },
    };
  }

  try {
    const snapshot = await request.service.getSnapshot(
      providerId,
      request.searchParams.get("refresh") === "true",
    );
    return { status: 200, body: snapshot };
  } catch (error) {
    if (
      error instanceof ProviderUsageNotFoundError
      || (error && typeof error === "object" && "code" in error
        && error.code === "provider_not_found")
    ) {
      return {
        status: 404,
        body: { error: "provider_not_found" },
      };
    }
    // 远端服务错误不透传，避免响应中泄漏认证信息或私有地址。
    return {
      status: 502,
      body: {
        error: "provider_usage_failed",
        message: "读取 Provider 额度失败",
      },
    };
  }
}
