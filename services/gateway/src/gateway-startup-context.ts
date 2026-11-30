import {
  resolveGatewayUserDirectories,
  type GatewayUserPathOptions,
} from "./user-paths.js";

const WINDOWS_SERVICE_RECOVERY_BUFFER_MS = 30_000;
const WINDOWS_SERVICE_MIN_STARTUP_TIMEOUT_MS = 30_000;
const WINDOWS_SERVICE_MAX_STARTUP_TIMEOUT_MS = 5 * 60_000;

export function resolveWindowsServiceStartupTimeoutMs(
  appServerStartupTimeoutMs: number,
): number {
  const requested = appServerStartupTimeoutMs + WINDOWS_SERVICE_RECOVERY_BUFFER_MS;
  return Math.max(
    WINDOWS_SERVICE_MIN_STARTUP_TIMEOUT_MS,
    Math.min(WINDOWS_SERVICE_MAX_STARTUP_TIMEOUT_MS, requested),
  );
}

export function resolveGatewayStartupEnvPath(
  env: NodeJS.ProcessEnv,
  options: GatewayUserPathOptions = {},
): string {
  return resolveGatewayUserDirectories(env, options).envPath;
}
