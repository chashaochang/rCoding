import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function checkConsoleJavaScript(directory) {
  const root = path.resolve(directory);
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.m?js$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
  if (files.length === 0) {
    throw new Error(`No Console JavaScript files found in ${root}`);
  }

  for (const file of files) {
    const result = spawnSync(process.execPath, ["--check", "--input-type=module"], {
      input: readFileSync(file, "utf8"),
      encoding: "utf8",
    });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(`Console JavaScript syntax check failed for ${file}\n${result.stderr}`);
    }
  }
  return files.length;
}

const scriptPath = fileURLToPath(import.meta.url);
if (process.argv[1] && path.resolve(process.argv[1]) === scriptPath) {
  const directory = process.argv[2]
    ?? path.resolve(import.meta.dirname, "../src/console-assets");
  console.log(`Console JavaScript syntax checked ${checkConsoleJavaScript(directory)} files`);
}
