import os from "node:os";
import path from "node:path";

export interface UserPathOptions {
  platform?: NodeJS.Platform;
  homedir?: () => string;
}

export interface GatewayUserPathOptions extends UserPathOptions {
  existsSync?: (candidate: string) => boolean;
}

export interface GatewayUserDirectories {
  configDirectory: string;
  dataDirectory: string;
  releaseDirectory: string;
  envPath: string;
  legacyWindowsInstall: boolean;
}

export function pathApiForPlatform(
  platform: NodeJS.Platform,
): typeof path.posix | typeof path.win32 {
  return platform === "win32" ? path.win32 : path.posix;
}

export function resolveUserHomeDirectory(
  env: NodeJS.ProcessEnv,
  options: UserPathOptions = {},
): string {
  const platform = options.platform ?? process.platform;
  const platformPath = pathApiForPlatform(platform);
  const homedir = options.homedir ?? os.homedir;
  const candidates: Array<string | undefined> = [];

  if (platform === "win32") {
    candidates.push(env.USERPROFILE);
    if (env.HOMEDRIVE && env.HOMEPATH) {
      candidates.push(platformPath.join(env.HOMEDRIVE, env.HOMEPATH));
    }
    candidates.push(env.HOME);
  } else {
    candidates.push(env.HOME);
  }

  try {
    candidates.push(homedir());
  } catch {
    // 后续统一返回可操作的目录解析错误。
  }

  for (const candidate of candidates) {
    const normalized = normalizeAbsolutePath(candidate, platformPath);
    if (!normalized) {
      continue;
    }
    if (
      platform === "win32" &&
      isWindowsSystemDirectory(normalized, env, platformPath)
    ) {
      continue;
    }
    return normalized;
  }

  if (platform === "win32") {
    throw new Error("Unable to resolve the Windows user profile directory.");
  }
  throw new Error("Unable to resolve the current user home directory.");
}

export function resolveUserScopedPath(
  configuredPath: string,
  homeDirectory: string,
  platform: NodeJS.Platform = process.platform,
): string {
  const platformPath = pathApiForPlatform(platform);
  const value = configuredPath.trim();
  if (!value) {
    throw new Error("User-scoped path cannot be empty.");
  }

  return platformPath.isAbsolute(value)
    ? platformPath.normalize(value)
    : platformPath.resolve(homeDirectory, value);
}

export function resolveWindowsLocalAppDataDirectory(
  env: NodeJS.ProcessEnv,
  options: UserPathOptions = {},
): string {
  const homeDirectory = resolveUserHomeDirectory(env, {
    ...options,
    platform: "win32",
  });
  if (env.LOCALAPPDATA?.trim()) {
    return resolveUserScopedPath(
      env.LOCALAPPDATA,
      homeDirectory,
      "win32",
    );
  }
  return path.win32.join(homeDirectory, "AppData", "Local");
}

export function resolveGatewayUserDirectories(
  env: NodeJS.ProcessEnv,
  options: GatewayUserPathOptions = {},
): GatewayUserDirectories {
  const platform = options.platform ?? process.platform;
  const platformPath = pathApiForPlatform(platform);
  const homeDirectory = resolveUserHomeDirectory(env, options);
  const existsSync = options.existsSync ?? (() => false);
  const currentConfigDirectory = env.RCODING_GATEWAY_CONFIG_DIR?.trim();
  const configuredEnvPath = env.RCODING_GATEWAY_ENV?.trim()
    || (currentConfigDirectory ? undefined : env.RCODEX_GATEWAY_ENV?.trim());
  const configuredDirectory = currentConfigDirectory || env.RCODEX_GATEWAY_CONFIG_DIR?.trim();
  const configuredDataDirectory = env.RCODING_GATEWAY_DATA_DIR?.trim() || env.RCODEX_GATEWAY_DATA_DIR?.trim();
  let configDirectory: string;
  let legacyWindowsInstall = false;

  if (configuredDirectory) {
    configDirectory = resolveUserScopedPath(
      configuredDirectory,
      homeDirectory,
      platform,
    );
  } else if (configuredEnvPath) {
    configDirectory = platformPath.dirname(
      resolveUserScopedPath(configuredEnvPath, homeDirectory, platform),
    );
  } else if (platform === "win32") {
    const legacyDirectory = path.win32.join(
      env.ProgramData?.trim() || "C:\\ProgramData",
      "rCodex",
      "Gateway",
    );
    const legacyEnvPath = path.win32.join(
      legacyDirectory,
      "gateway.env",
    );
    legacyWindowsInstall = existsSync(legacyEnvPath);
    configDirectory = legacyWindowsInstall
      ? legacyDirectory
      : path.win32.join(
          resolveWindowsLocalAppDataDirectory(env, options),
          "rCodex",
          "Gateway",
        );
  } else {
    configDirectory = platformPath.join(
      homeDirectory,
      ".rcodex",
      "gateway",
    );
  }

  const envPath = configuredEnvPath
    ? resolveUserScopedPath(configuredEnvPath, homeDirectory, platform)
    : platformPath.join(configDirectory, "gateway.env");
  const dataDirectory = configuredDataDirectory
    ? resolveUserScopedPath(
        configuredDataDirectory,
        homeDirectory,
        platform,
      )
    : platformPath.join(configDirectory, "data");
  const releaseDirectory = env.GATEWAY_APP_RELEASE_DIR?.trim()
    ? resolveUserScopedPath(
        env.GATEWAY_APP_RELEASE_DIR,
        homeDirectory,
        platform,
      )
    : platformPath.join(configDirectory, "releases");

  return {
    configDirectory,
    dataDirectory,
    releaseDirectory,
    envPath,
    legacyWindowsInstall,
  };
}

function normalizeAbsolutePath(
  candidate: string | undefined,
  platformPath: typeof path.posix | typeof path.win32,
): string | undefined {
  const value = candidate?.trim();
  if (!value || !platformPath.isAbsolute(value)) {
    return undefined;
  }
  return platformPath.normalize(value);
}

function isWindowsSystemDirectory(
  candidate: string,
  env: NodeJS.ProcessEnv,
  platformPath: typeof path.win32,
): boolean {
  const systemRoot = normalizeAbsolutePath(
    env.SystemRoot ?? env.SYSTEMROOT,
    platformPath,
  );
  if (!systemRoot) {
    return false;
  }

  const normalizedCandidate = candidate.toLocaleLowerCase("en-US");
  const normalizedSystemRoot = systemRoot.toLocaleLowerCase("en-US");
  return (
    normalizedCandidate === normalizedSystemRoot ||
    normalizedCandidate.startsWith(`${normalizedSystemRoot}\\`)
  );
}
