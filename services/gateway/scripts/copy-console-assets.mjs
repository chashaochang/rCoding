import fs from "node:fs/promises";
import path from "node:path";
import { syncConsoleVendor } from "./sync-console-vendor.mjs";

const gatewayRoot = path.resolve(import.meta.dirname, "..");
const sourceDir = path.join(gatewayRoot, "src", "console-assets");
const targetDir = path.join(gatewayRoot, "dist", "console-assets");

await syncConsoleVendor();
await fs.rm(targetDir, { recursive: true, force: true });
await fs.cp(sourceDir, targetDir, { recursive: true });
