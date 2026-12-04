import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { pipeFileToResponse } from "./http-file-stream.js";

test("pipeFileToResponse 完整传输文件内容", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcoding-file-stream-"));
  const filePath = path.join(dir, "a.txt");
  await writeFile(filePath, "hello stream");
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    void pipeFileToResponse(filePath, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const body = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    assert.equal(body, "hello stream");
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("客户端中途断开时视为正常结束", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rcoding-file-stream-"));
  const filePath = path.join(dir, "big.bin");
  await writeFile(filePath, Buffer.alloc(32 * 1024 * 1024));
  let settled: Promise<unknown> | undefined;
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    settled = pipeFileToResponse(filePath, res).then(() => "ok", (error: unknown) => error);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await new Promise<void>((resolve) => {
      const req = http.get(`http://127.0.0.1:${port}/`, (res) => {
        res.once("data", () => {
          req.destroy();
          resolve();
        });
      });
      req.on("error", () => undefined);
    });
    assert.equal(await settled, "ok");
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("文件不存在时向上抛出读取错误", async () => {
  let settled: Promise<unknown> | undefined;
  const server = http.createServer((_req, res) => {
    settled = pipeFileToResponse(path.join(os.tmpdir(), "rcoding-missing-file-xyz"), res)
      .then(() => "ok", (error: NodeJS.ErrnoException) => error.code);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    await fetch(`http://127.0.0.1:${port}/`).catch(() => undefined);
    assert.equal(await settled, "ENOENT");
  } finally {
    server.close();
  }
});
