import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeJsonFileAtomic } from "./atomic-json-file.js";

test("原子 JSON 写入失败时保留原正式文件", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-atomic-json-"));
  const filePath = path.join(directory, "usage-ledger.json");
  fs.writeFileSync(filePath, JSON.stringify({ revision: 1 }), "utf8");

  try {
    assert.throws(
      () => writeJsonFileAtomic(filePath, { revision: 2 }, {
        writeFileSync: () => {
          const error = new Error("no space left on device") as NodeJS.ErrnoException;
          error.code = "ENOSPC";
          throw error;
        },
      }),
      { code: "ENOSPC" },
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, "utf8")), {
      revision: 1,
    });
    assert.deepEqual(fs.readdirSync(directory), ["usage-ledger.json"]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test("原子 JSON 写入成功后替换正式文件并清理临时文件", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-atomic-json-"));
  const filePath = path.join(directory, "usage-ledger.json");
  fs.writeFileSync(filePath, JSON.stringify({ revision: 1 }), "utf8");

  try {
    writeJsonFileAtomic(filePath, { revision: 2 });
    assert.deepEqual(JSON.parse(fs.readFileSync(filePath, "utf8")), {
      revision: 2,
    });
    assert.deepEqual(fs.readdirSync(directory), ["usage-ledger.json"]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
