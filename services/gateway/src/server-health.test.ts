import assert from "node:assert/strict";
import test from "node:test";
import {
  buildServerHealthSnapshot,
  SystemCpuUsageSampler,
  type BuildServerHealthInput,
} from "./server-health.js";

const baseGateway: BuildServerHealthInput["gateway"] = {
  host: "0.0.0.0",
  port: 8787,
  dataDir: process.cwd(),
  appReleaseDirectory: process.cwd(),
  allowedFilesystemRoots: [process.cwd()],
};

test("server health snapshot exposes safe runtime data", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: [process.cwd()],
  });

  assert.ok(snapshot.sampledAt);
  assert.ok(snapshot.cpu.coreCount >= 1);
  assert.ok(snapshot.memory.totalBytes > 0);
  assert.ok(snapshot.runtime.pid > 0);
  assert.ok(snapshot.disks.length >= 1);
  assert.equal(JSON.stringify(snapshot).includes("GATEWAY_AUTH_PASSWORD"), false);
  assert.equal(JSON.stringify(snapshot).toLowerCase().includes("mac"), false);
});

test("server health snapshot degrades when a disk path cannot be read", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/rcoding-missing-disk"],
    system: {
      cpus: () => [
        {
          model: "Test CPU",
          speed: 3000,
          times: { user: 10, nice: 0, sys: 5, idle: 85, irq: 0 },
        },
      ],
      loadavg: () => [0.2, 0.2, 0.2],
      totalmem: () => 8 * 1024 ** 3,
      freemem: () => 5 * 1024 ** 3,
    },
    statfs: async () => {
      throw new Error("statfs failed");
    },
  });

  assert.equal(snapshot.degraded, true);
  assert.equal(snapshot.status, "attention");
  assert.equal(snapshot.disks[0]?.available, false);
  assert.equal(snapshot.risks.some((risk) => risk.id === "disk-unavailable"), true);
});

test("OpenHarmony server health reads available proc metrics", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    processInfo: { platform: "openharmony" },
    diskPaths: [],
    readTextFile: async (targetPath) => {
      if (targetPath === "/proc/meminfo") {
        return "SwapTotal: 2048 kB\nSwapFree: 1024 kB\n";
      }
      throw new Error("ENOENT");
    },
    readDirectory: async () => [],
  });
  assert.equal(snapshot.runtime.platform, "openharmony");
  assert.equal(snapshot.linux?.swap?.totalBytes, 2048 * 1024);
  assert.equal(snapshot.linux?.swap?.freeBytes, 1024 * 1024);
  assert.equal(snapshot.linux?.swap?.usedPercent, 50);
});

test("server health snapshot marks low disk and memory pressure as risks", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data"],
    system: {
      cpus: () => [
        {
          model: "Test CPU",
          speed: 3000,
          times: { user: 10, nice: 0, sys: 10, idle: 80, irq: 0 },
        },
      ],
      loadavg: () => [2.5, 2, 1.5],
      totalmem: () => 1_000,
      freemem: () => 50,
      uptime: () => 3600,
      networkInterfaces: () => ({
        eth0: [
          {
            address: "192.168.1.10",
            netmask: "255.255.255.0",
            family: "IPv4",
            internal: false,
            cidr: "192.168.1.10/24",
            mac: "00:11:22:33:44:55",
          },
        ],
      }),
    },
    processInfo: {
      pid: 1234,
      version: "v22.0.0",
      platform: "linux",
      arch: "x64",
      uptime: () => 120,
      memoryUsage: () => ({
        rss: 900,
        heapTotal: 700,
        heapUsed: 600,
        external: 0,
        arrayBuffers: 0,
      }),
    },
    statfs: async () => ({
      type: 0,
      bsize: 1,
      blocks: 1_000,
      bfree: 40,
      bavail: 40,
      files: 1_000,
      ffree: 100,
    }),
  });

  assert.equal(snapshot.status, "risk");
  assert.equal(snapshot.memory.usedPercent >= 95, true);
  assert.equal(snapshot.disks[0]?.usedPercent, 96);
  assert.equal(snapshot.risks.some((risk) => risk.id === "memory-critical"), true);
  assert.equal(snapshot.risks.some((risk) => risk.id === "disk-critical"), true);
  assert.equal(JSON.stringify(snapshot).includes("00:11:22:33:44:55"), false);
});

test("server health CPU uses the delta between adjacent system samples", async () => {
  const sampler = new SystemCpuUsageSampler([{
    model: "Test CPU",
    speed: 3000,
    times: { user: 100, nice: 0, sys: 0, idle: 900, irq: 0 },
  }]);
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data"],
    cpuUsageSampler: sampler,
    system: {
      cpus: () => [{
        model: "Test CPU",
        speed: 3000,
        times: { user: 150, nice: 0, sys: 50, idle: 1_000, irq: 0 },
      }],
      loadavg: () => [0.2, 0.1, 0.1],
    },
    statfs: async () => ({
      type: 1,
      bsize: 1,
      blocks: 1_000,
      bfree: 500,
      bavail: 500,
      files: 1_000,
      ffree: 500,
    }),
  });

  assert.equal(snapshot.cpu.usagePercent, 50);
});

test("server health deduplicates paths on the same filesystem", async () => {
  const snapshot = await buildServerHealthSnapshot({
    gateway: baseGateway,
    diskPaths: ["/data/project", "/data/releases"],
    statfs: async () => ({
      type: 0xEF53,
      bsize: 4096,
      blocks: 1_000,
      bfree: 400,
      bavail: 350,
      files: 10_000,
      ffree: 8_000,
    }),
  });

  assert.equal(snapshot.disks.length, 1);
  assert.equal(snapshot.disks[0]?.path, "/data/project");
});
