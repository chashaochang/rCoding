import assert from "node:assert/strict";
import test from "node:test";

import { normalizeConsoleVersion } from "../src/console-version.js";

test("Console 版本只接受有限长度的发布版本字符串", () => {
  assert.equal(normalizeConsoleVersion(" 1.5.1-beta.2+build.7 "), "1.5.1-beta.2+build.7");
  assert.equal(normalizeConsoleVersion("console_2026.09.20"), "console_2026.09.20");

  for (const invalid of [
    "",
    "../1.5.1",
    "1.5.1/latest",
    "1.5.1 beta",
    "\u00001.5.1",
    "v".repeat(81),
  ]) {
    assert.equal(normalizeConsoleVersion(invalid), "", invalid);
  }
});
