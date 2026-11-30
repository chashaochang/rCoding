import {
  isExtensionCategoryId,
  type ExtensionCategoryId,
  type GatewayExtensionCategoryList,
} from "./extension-center-types.js";
import {
  ExtensionCenterNotFoundError,
  ExtensionCenterUnavailableError,
  ExtensionCenterValidationError,
  type ExtensionCategoryQuery,
} from "./extension-center-service.js";

export type ExtensionCenterRoute =
  | { kind: "sources-list" }
  | {
      kind: "category-list";
      sourceId: string;
      category: ExtensionCategoryId;
    };

export interface ExtensionCenterRouteService {
  listSources(): Promise<unknown[]>;
  listCategory(
    sourceId: string,
    category: ExtensionCategoryId,
    query?: ExtensionCategoryQuery,
  ): Promise<GatewayExtensionCategoryList>;
}

export interface ExtensionCenterRouteResult {
  statusCode: number;
  body: unknown;
}

export interface ExtensionCenterRouteLog {
  sourceId: string;
  category: ExtensionCategoryId;
  durationMs: number;
  itemCount: number;
  truncated: boolean;
  mode: string;
}

export interface HandleExtensionCenterRouteInput {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  service: ExtensionCenterRouteService;
  isWorkspaceAllowed: (cwd: string) => boolean;
  log?: (entry: ExtensionCenterRouteLog) => void;
}

function safeDecode(value: string): string | undefined {
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded || undefined;
  } catch {
    return undefined;
  }
}

export function matchExtensionCenterRoute(
  method: string,
  pathname: string,
): ExtensionCenterRoute | undefined {
  if (method !== "GET") return undefined;
  if (pathname === "/extensions/sources") {
    return { kind: "sources-list" };
  }

  const match = pathname.match(/^\/extensions\/sources\/([^/]+)\/([^/]+)$/);
  if (!match) return undefined;
  const sourceId = safeDecode(match[1] ?? "");
  const category = safeDecode(match[2] ?? "");
  if (!sourceId || !category || !isExtensionCategoryId(category)) {
    return undefined;
  }
  return { kind: "category-list", sourceId, category };
}

export async function handleExtensionCenterRoute(
  input: HandleExtensionCenterRouteInput,
): Promise<ExtensionCenterRouteResult | undefined> {
  const route = matchExtensionCenterRoute(input.method, input.pathname);
  if (!route) return undefined;

  try {
    if (route.kind === "sources-list") {
      return {
        statusCode: 200,
        body: { sources: await input.service.listSources() },
      };
    }

    const cwd = input.searchParams.get("cwd")?.trim() || undefined;
    if (cwd && !input.isWorkspaceAllowed(cwd)) {
      return {
        statusCode: 400,
        body: {
          error: "invalid_workspace_path",
          message: "工作目录不在允许访问范围内",
        },
      };
    }
    const startedAt = Date.now();
    const result = await input.service.listCategory(
      route.sourceId,
      route.category,
      {
        ...(cwd ? { cwd } : {}),
        refresh: input.searchParams.get("refresh") === "true",
      },
    );
    input.log?.({
      sourceId: route.sourceId,
      category: route.category,
      durationMs: Math.max(0, Date.now() - startedAt),
      itemCount: result.items.length,
      truncated: result.truncated,
      mode: result.mode,
    });
    return { statusCode: 200, body: result };
  } catch (error) {
    if (error instanceof ExtensionCenterValidationError) {
      return {
        statusCode: 400,
        body: {
          error: "invalid_extension_request",
          message: error.message,
        },
      };
    }
    if (error instanceof ExtensionCenterNotFoundError) {
      return {
        statusCode: 404,
        body: { error: "extension_not_found", message: error.message },
      };
    }
    if (error instanceof ExtensionCenterUnavailableError) {
      return {
        statusCode: 503,
        body: { error: "extension_unavailable", message: error.message },
      };
    }
    return {
      statusCode: 503,
      body: {
        error: "extension_unavailable",
        message: "扩展目录暂不可用，请稍后重试。",
      },
    };
  }
}
