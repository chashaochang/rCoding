import fs from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

const gatewayRoot = path.resolve(import.meta.dirname, "..");
const entryPath = path.join(gatewayRoot, "scripts", "console-code-reader-entry.js");
const outputPath = path.join(
  gatewayRoot,
  "dist",
  "console-assets",
  "vendor",
  "code-reader-6.0.0.mjs",
);
const maxBundleBytes = 1.5 * 1_048_576;

await fs.mkdir(path.dirname(outputPath), { recursive: true });
await build({
  entryPoints: [entryPath],
  outfile: outputPath,
  bundle: true,
  format: "esm",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  sourcemap: false,
});

const stats = await fs.stat(outputPath);
if (stats.size > maxBundleBytes) {
  throw new Error(`Console 代码阅读器 bundle 过大: ${stats.size} bytes`);
}
console.log(`code-reader-6.0.0.mjs ${stats.size} bytes`);
