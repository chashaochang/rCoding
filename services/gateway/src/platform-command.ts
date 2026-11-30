import type {
  ChildProcess,
  SpawnOptions,
} from "node:child_process";
import { createRequire } from "node:module";

export type PlatformSpawn = (
  command: string,
  args: string[],
  options: SpawnOptions,
) => ChildProcess;

const require = createRequire(import.meta.url);
const crossSpawn = require("cross-spawn") as PlatformSpawn;

export function spawnPlatformCommand(
  command: string,
  args: string[],
  options: SpawnOptions,
  spawn: PlatformSpawn = crossSpawn,
): ChildProcess {
  return spawn(command, [...args], {
    ...options,
    windowsHide: options.windowsHide ?? true,
  });
}
