import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const filePaneSource = () =>
  readFileSync(new URL("./console-assets/console-file-pane.js", import.meta.url), "utf8");

test("Console 文件下载未取得保存句柄时允许浏览器回退", () => {
  const source = filePaneSource();
  assert.match(source, /let handle;/);
  assert.match(source, /handle = await window\.showSaveFilePicker/);
  assert.match(source, /catch \(pickerError\)/);
  assert.match(source, /pickerError\?\.name === "AbortError"/);
  assert.match(source, /handle = undefined/);
});

test("Console 文件下载取得保存句柄后写入失败不触发第二次保存", () => {
  const source = filePaneSource();
  assert.match(source, /if \(handle\) \{[\s\S]*?writable = await handle\.createWritable\(\)/);
  assert.doesNotMatch(source, /catch \(pickerError\)[\s\S]*?writable = undefined/);
});
