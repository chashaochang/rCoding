import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkConsoleJavaScript } from "../scripts/check-console-javascript.mjs";

test("Console JavaScript source files pass the parser used by the build", () => {
  const directory = fileURLToPath(new URL("./console-assets/", import.meta.url));
  assert.ok(checkConsoleJavaScript(directory) > 0);
});

test("Console JavaScript check rejects duplicate declarations in nested modules", (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rcoding-console-syntax-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const nested = path.join(directory, "vendor");
  mkdirSync(nested);
  writeFileSync(path.join(directory, "console.js"), "export const ready = true;\n");
  const modulePath = path.join(nested, "quota.mjs");
  writeFileSync(
    modulePath,
    "const topbarQuotaController = {};\nconst topbarQuotaController = {};\n",
  );

  assert.throws(
    () => checkConsoleJavaScript(directory),
    (error: Error) => error.message.includes(modulePath)
      && error.message.includes("topbarQuotaController")
      && error.message.includes("SyntaxError"),
  );
});

test("Console JavaScript check accepts browser modules and ignores other assets", (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rcoding-console-syntax-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const nested = path.join(directory, "vendor");
  mkdirSync(nested);
  writeFileSync(
    path.join(directory, "console.js"),
    'import { quota } from "./vendor/quota.mjs?v=test";\nwindow.quota = quota;\n',
  );
  writeFileSync(path.join(nested, "quota.mjs"), "export const quota = document.title;\n");
  writeFileSync(path.join(directory, "console.css"), "body { color: red; }\n");

  assert.equal(checkConsoleJavaScript(directory), 2);
});

test("Console JavaScript check rejects an empty asset directory", (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "rcoding-console-syntax-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  assert.throws(() => checkConsoleJavaScript(directory), /No Console JavaScript files/);
});
