import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  pathApiForPlatform,
  resolveGatewayUserDirectories,
  resolveUserHomeDirectory,
  resolveWindowsLocalAppDataDirectory,
  type UserPathOptions,
} from "./user-paths.js";

const MIGRATION_MARKER = ".rcoding-directory-migration.json";
const PATH_KEYS = new Set([
  "RCODING_GATEWAY_ENV", "RCODEX_GATEWAY_ENV",
  "RCODING_GATEWAY_CONFIG_DIR", "RCODEX_GATEWAY_CONFIG_DIR",
  "RCODING_GATEWAY_DATA_DIR", "RCODEX_GATEWAY_DATA_DIR",
  "GATEWAY_DATA_DIR", "GATEWAY_APP_RELEASE_DIR", "GATEWAY_UPDATE_MANIFEST_FILE",
  "GATEWAY_ASSISTANT_DATA_DIR", "GATEWAY_PI_AGENT_RUNTIME_DIR",
  "GATEWAY_CODEX_RUNTIME_DIR", "GATEWAY_CLAUDE_RUNTIME_DIR",
  "CODEX_HOME", "CLAUDE_HOME",
]);
const LEGACY_RUNTIME_DIRECTORIES = {
  GATEWAY_ASSISTANT_DATA_DIR: "assistant-sessions",
  GATEWAY_CODEX_RUNTIME_DIR: "plugins/codex",
  GATEWAY_CLAUDE_RUNTIME_DIR: "plugins/claude-code",
  GATEWAY_PI_AGENT_RUNTIME_DIR: "plugins/pi-agent",
};

interface DirectoryMove {
  source: string;
  destination: string;
}

function directoryMoves(
  env: NodeJS.ProcessEnv,
  options: UserPathOptions,
  configuredPath: string | undefined,
): DirectoryMove[] {
  const platform = options.platform ?? process.platform;
  const platformPath = pathApiForPlatform(platform);
  const home = resolveUserHomeDirectory(env, options);
  if (platform === "win32") {
    const localAppData = resolveWindowsLocalAppDataDirectory(env, options);
    const destination = platformPath.join(localAppData, "rCoding", "Gateway");
    const sharedDirectory = platformPath.join(env.ProgramData || "C:\\ProgramData", "rCodex", "Gateway");
    const sources = [platformPath.join(localAppData, "rCodex", "Gateway"), sharedDirectory];
    const configuredSource = configuredPath && sources.find((source) => {
      const relative = platformPath.relative(source, platformPath.resolve(home, configuredPath));
      return relative === "" || (!relative.startsWith("..") && !platformPath.isAbsolute(relative));
    });
    // Legacy installations preferred ProgramData when it contained gateway.env.
    if (configuredSource === sharedDirectory
      || (!configuredSource && fs.existsSync(platformPath.join(sharedDirectory, "gateway.env")))) {
      sources.reverse();
    }
    return [
      ...sources.map((source) => ({ source, destination })),
      { source: platformPath.join(home, ".rcodex"), destination: platformPath.join(home, ".rcoding") },
    ];
  }
  return [{
    source: platformPath.join(home, ".rcodex"),
    destination: platformPath.join(home, ".rcoding"),
  }];
}

function lstatIfPresent(candidate: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(candidate);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function migrateDirectory(move: DirectoryMove): boolean {
  const markerPath = path.join(move.destination, MIGRATION_MARKER);
  if (fs.existsSync(move.destination)) {
    if (!fs.existsSync(markerPath)) {
      const sourceStat = lstatIfPresent(move.source);
      if (!sourceStat) return false;
      if (fs.realpathSync(move.source) === fs.realpathSync(move.destination)) return true;
      if (fs.readdirSync(move.destination).length === 0) {
        fs.rmdirSync(move.destination);
        return migrateDirectory(move);
      }
      throw new Error(`Gateway migration found conflicting directories: ${move.source} and ${move.destination}. Move or merge one directory before retrying, or configure a separate custom RCODING_GATEWAY_CONFIG_DIR.`);
    }
    const recorded = JSON.parse(fs.readFileSync(markerPath, "utf8")) as DirectoryMove;
    if (recorded.source !== move.source || recorded.destination !== move.destination) return false;
  } else {
    const sourceStat = lstatIfPresent(move.source);
    if (!sourceStat) return false;
    if (!sourceStat.isDirectory() && !fs.statSync(move.source).isDirectory()) {
      throw new Error(`Gateway migration source is not a directory: ${move.source}`);
    }
    fs.mkdirSync(path.dirname(move.destination), { recursive: true });
    // Rename preserves SQLite/WAL files and open handles. The marker lets the next
    // invocation restore the legacy alias if migration was interrupted.
    const temporaryMarkerName = `${MIGRATION_MARKER}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(path.join(move.source, temporaryMarkerName), JSON.stringify(move), { mode: 0o600 });
      fs.renameSync(path.join(move.source, temporaryMarkerName), path.join(move.source, MIGRATION_MARKER));
      fs.renameSync(move.source, move.destination);
    } catch (error) {
      const concurrentSource = lstatIfPresent(move.source);
      const completedConcurrently = fs.existsSync(markerPath)
        && (!concurrentSource || fs.realpathSync(move.source) === fs.realpathSync(move.destination));
      if (!completedConcurrently) throw error;
    } finally {
      fs.rmSync(path.join(move.source, temporaryMarkerName), { force: true });
      fs.rmSync(path.join(move.destination, temporaryMarkerName), { force: true });
    }
  }

  const sourceStat = lstatIfPresent(move.source);
  if (sourceStat) {
    if (fs.realpathSync(move.source) !== fs.realpathSync(move.destination)) {
      throw new Error(`Gateway migration found conflicting directories: ${move.source} and ${move.destination}`);
    }
  } else {
    try {
      fs.symlinkSync(move.destination, move.source, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      if (fs.realpathSync(move.source) !== fs.realpathSync(move.destination)) throw error;
    }
  }
  return true;
}

/** Migrate only the default installation. Explicit custom directories keep their ownership. */
export function migrateGatewayUserDirectories(
  env: NodeJS.ProcessEnv = process.env,
  options: UserPathOptions = {},
): void {
  const platform = options.platform ?? process.platform;
  const platformPath = pathApiForPlatform(platform);
  const configuredPath = env.RCODING_GATEWAY_CONFIG_DIR || env.RCODEX_GATEWAY_CONFIG_DIR
    || env.RCODING_GATEWAY_ENV || env.RCODEX_GATEWAY_ENV;
  const moves = directoryMoves(env, options, configuredPath);
  if (configuredPath) {
    const candidate = platformPath.resolve(resolveUserHomeDirectory(env, options), configuredPath);
    const belongsToDefault = moves.some(({ source, destination }) =>
      [source, destination].some((root) => {
        const relative = platformPath.relative(root, candidate);
        return relative === "" || (!relative.startsWith("..") && !platformPath.isAbsolute(relative));
      }));
    if (!belongsToDefault) return;
  }

  const migrated = moves.filter(migrateDirectory);
  if (!migrated.length) return;
  const rewritePath = (value: string): string => {
    const candidate = platformPath.resolve(resolveUserHomeDirectory(env, options), value);
    for (const move of migrated) {
      const relative = platformPath.relative(move.source, candidate);
      if (relative === "" || (!relative.startsWith("..") && !platformPath.isAbsolute(relative))) {
        return platformPath.join(move.destination, relative);
      }
    }
    return value;
  };
  for (const key of PATH_KEYS) {
    if (env[key]?.trim()) env[key] = rewritePath(env[key]!);
  }

  const envPath = resolveGatewayUserDirectories(env, options).envPath;
  const envExists = fs.existsSync(envPath);
  const content = envExists ? fs.readFileSync(envPath, "utf8") : "";
  const persistedPathKeys = new Set<string>();
  let updated = content.replace(/^([ \t]*([A-Z][A-Z0-9_]*)[ \t]*=[ \t]*)([^\r\n]*)/gm,
    (line, prefix: string, key: string, value: string) => {
      if (!PATH_KEYS.has(key) || !value.trim()) return line;
      persistedPathKeys.add(key);
      return `${prefix}${rewritePath(value.trim())}`;
    });

  // Older Windows installations kept these defaults under HOME, independently
  // of the LocalAppData or ProgramData directory containing gateway.env.
  const homeRoot = platformPath.join(resolveUserHomeDirectory(env, options), ".rcodex");
  const migratedHome = migrated.find((move) => move.source === homeRoot);
  if (migratedHome) {
    for (const [key, relativePath] of Object.entries(LEGACY_RUNTIME_DIRECTORIES)) {
      const directory = platformPath.join(migratedHome.destination, "gateway", relativePath);
      if (env[key]?.trim() || persistedPathKeys.has(key) || !fs.existsSync(directory)) continue;
      env[key] = directory;
      updated += `${updated && !updated.endsWith("\n") ? "\n" : ""}${key}=${directory}\n`;
    }
  }
  if (!envExists || updated === content) return;
  const temporaryPath = `${envPath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporaryPath, updated, { mode: fs.statSync(envPath).mode & 0o777 });
    fs.renameSync(temporaryPath, envPath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
}
