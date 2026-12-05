import fs from "node:fs";
import os, { type NetworkInterfaceInfo } from "node:os";
import path from "node:path";

export type ServerHealthTone = "ok" | "attention" | "risk";

export interface ServerHealthRisk {
  id: string;
  label: string;
  tone: ServerHealthTone;
  detail: string;
}

export interface ServerCpuHealth {
  model: string;
  coreCount: number;
  usagePercent: number;
  loadAverage: {
    oneMinute: number;
    fiveMinutes: number;
    fifteenMinutes: number;
  };
  loadPerCorePercent: number;
}

export interface ServerMemoryHealth {
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
  process: {
    rssBytes: number;
    heapTotalBytes: number;
    heapUsedBytes: number;
    externalBytes: number;
    arrayBuffersBytes: number;
  };
}

export interface ServerDiskHealth {
  path: string;
  label: string;
  available: boolean;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
  filesTotal: number;
  filesFree: number;
  filesUsedPercent: number;
  error?: string;
}

export interface ServerRuntimeHealth {
  pid: number;
  nodeVersion: string;
  platform: NodeJS.Platform | string;
  arch: string;
  processUptimeSeconds: number;
  systemUptimeSeconds: number;
}

export interface ServerNetworkHealth {
  host: string;
  port: number;
  addresses: Array<{
    name: string;
    family: string;
    address: string;
    internal: boolean;
  }>;
}

export interface ServerLinuxHealth {
  swap?: {
    totalBytes: number;
    freeBytes: number;
    usedPercent: number;
  };
  pressure?: Record<string, LinuxPressureSnapshot>;
  thermal?: Array<{
    name: string;
    temperatureCelsius: number;
  }>;
  cgroup?: {
    memoryMaxBytes?: number;
    memoryCurrentBytes?: number;
    cpuMax?: string;
  };
}

export interface LinuxPressureSnapshot {
  someAvg10?: number;
  someAvg60?: number;
  someAvg300?: number;
  fullAvg10?: number;
  fullAvg60?: number;
  fullAvg300?: number;
}

export interface ServerHealthSnapshot {
  sampledAt: string;
  status: ServerHealthTone;
  degraded: boolean;
  cpu: ServerCpuHealth;
  memory: ServerMemoryHealth;
  disks: ServerDiskHealth[];
  runtime: ServerRuntimeHealth;
  network: ServerNetworkHealth;
  linux?: ServerLinuxHealth;
  risks: ServerHealthRisk[];
}

export interface ServerSlowHealthSnapshot {
  disks: ServerDiskHealth[];
  network: ServerNetworkHealth;
  linux?: ServerLinuxHealth;
}

export interface BuildServerHealthInput {
  gateway: {
    host: string;
    port: number;
    dataDir: string;
    appReleaseDirectory: string;
    allowedFilesystemRoots: string[];
  };
  now?: Date;
  diskPaths?: string[];
  system?: Partial<SystemReader>;
  processInfo?: Partial<ProcessReader>;
  statfs?: (targetPath: string) => Promise<StatFsLike>;
  readTextFile?: (targetPath: string) => Promise<string>;
  readDirectory?: (targetPath: string) => Promise<string[]>;
  cpuUsageSampler?: SystemCpuUsageSampler;
  slowHealth?: ServerSlowHealthSnapshot;
}

interface SystemReader {
  cpus: () => CpuInfoLike[];
  loadavg: () => number[];
  totalmem: () => number;
  freemem: () => number;
  uptime: () => number;
  networkInterfaces: () => NodeJS.Dict<NetworkInterfaceInfo[]>;
}

interface ProcessReader {
  pid: number;
  version: string;
  platform: NodeJS.Platform | string;
  arch: string;
  uptime: () => number;
  memoryUsage: () => NodeJS.MemoryUsage;
}

interface CpuInfoLike {
  model: string;
  speed: number;
  times: {
    user: number;
    nice: number;
    sys: number;
    idle: number;
    irq: number;
  };
}

interface StatFsLike {
  type?: number | bigint;
  bsize: number | bigint;
  blocks: number | bigint;
  bfree: number | bigint;
  bavail: number | bigint;
  files?: number | bigint;
  ffree?: number | bigint;
}

const BYTES_IN_KIB = 1024;
const DEFAULT_LOW_DISK_PERCENT = 10;
const CRITICAL_LOW_DISK_PERCENT = 5;
const DEFAULT_HIGH_MEMORY_PERCENT = 90;
const CRITICAL_HIGH_MEMORY_PERCENT = 95;
const HIGH_LOAD_PER_CORE_PERCENT = 150;
const CRITICAL_LOAD_PER_CORE_PERCENT = 300;

interface CpuTimeTotals {
  total: number;
  idle: number;
}

export class SystemCpuUsageSampler {
  private previous: CpuTimeTotals;

  constructor(initialCpus: CpuInfoLike[] = os.cpus()) {
    this.previous = aggregateCpuTimes(initialCpus);
  }

  sample(cpus: CpuInfoLike[]): number {
    const current = aggregateCpuTimes(cpus);
    const totalDelta = current.total - this.previous.total;
    const idleDelta = current.idle - this.previous.idle;
    this.previous = current;
    if (totalDelta <= 0) {
      return 0;
    }
    return Math.max(0, Math.min(100, ((totalDelta - idleDelta) / totalDelta) * 100));
  }
}

export async function buildServerHealthSnapshot(
  input: BuildServerHealthInput,
): Promise<ServerHealthSnapshot> {
  const system = buildSystemReader(input.system);
  const processReader = buildProcessReader(input.processInfo);
  const statfs = input.statfs ?? fs.promises.statfs;
  const readTextFile = input.readTextFile ?? readUtf8File;
  const readDirectory = input.readDirectory ?? readDirNames;
  const now = input.now ?? new Date();
  const cpu = buildCpuHealth(system, input.cpuUsageSampler);
  const memory = buildMemoryHealth(system, processReader);
  const runtime = buildRuntimeHealth(system, processReader);
  const slowHealth = input.slowHealth ?? await buildServerSlowHealthSnapshotWithReaders(
    input,
    system,
    processReader,
    statfs,
    readTextFile,
    readDirectory,
  );
  const { disks, network, linux } = slowHealth;
  const risks = [
    ...cpuRisks(cpu),
    ...memoryRisks(memory),
    ...diskRisks(disks),
    ...linuxRisks(linux),
  ];
  const degraded = disks.some((disk) => !disk.available);

  return {
    sampledAt: now.toISOString(),
    status: overallTone(risks, degraded),
    degraded,
    cpu,
    memory,
    disks,
    runtime,
    network,
    linux,
    risks,
  };
}

export async function buildServerSlowHealthSnapshot(
  input: BuildServerHealthInput,
): Promise<ServerSlowHealthSnapshot> {
  return buildServerSlowHealthSnapshotWithReaders(
    input,
    buildSystemReader(input.system),
    buildProcessReader(input.processInfo),
    input.statfs ?? fs.promises.statfs,
    input.readTextFile ?? readUtf8File,
    input.readDirectory ?? readDirNames,
  );
}

async function buildServerSlowHealthSnapshotWithReaders(
  input: BuildServerHealthInput,
  system: SystemReader,
  processReader: ProcessReader,
  statfs: (targetPath: string) => Promise<StatFsLike>,
  readTextFile: (targetPath: string) => Promise<string>,
  readDirectory: (targetPath: string) => Promise<string[]>,
): Promise<ServerSlowHealthSnapshot> {
  const disks = await buildDiskHealth(input, statfs);
  const network = buildNetworkHealth(input.gateway, system);
  const linux = await buildLinuxHealth(
    processReader.platform,
    readTextFile,
    readDirectory,
  );
  return { disks, network, linux };
}

function buildSystemReader(overrides: Partial<SystemReader> = {}): SystemReader {
  return {
    cpus: overrides.cpus ?? os.cpus,
    loadavg: overrides.loadavg ?? os.loadavg,
    totalmem: overrides.totalmem ?? os.totalmem,
    freemem: overrides.freemem ?? os.freemem,
    uptime: overrides.uptime ?? os.uptime,
    networkInterfaces: overrides.networkInterfaces ?? os.networkInterfaces,
  };
}

function buildProcessReader(
  overrides: Partial<ProcessReader> = {},
): ProcessReader {
  return {
    pid: overrides.pid ?? process.pid,
    version: overrides.version ?? process.version,
    platform: overrides.platform ?? process.platform,
    arch: overrides.arch ?? process.arch,
    uptime: overrides.uptime ?? process.uptime,
    memoryUsage: overrides.memoryUsage ?? process.memoryUsage,
  };
}

function buildCpuHealth(
  system: SystemReader,
  sampler?: SystemCpuUsageSampler,
): ServerCpuHealth {
  const cpus = system.cpus();
  const first = cpus[0];
  const coreCount = Math.max(1, cpus.length);
  const averageUsage = sampler
    ? sampler.sample(cpus)
    : cpus.reduce((total, cpu) => total + cpuUsage(cpu), 0) / coreCount;
  const load = system.loadavg();
  const oneMinuteLoad = readNumber(load[0]);

  return {
    model: first?.model || "unknown",
    coreCount,
    usagePercent: roundPercent(averageUsage),
    loadAverage: {
      oneMinute: roundNumber(oneMinuteLoad),
      fiveMinutes: roundNumber(readNumber(load[1])),
      fifteenMinutes: roundNumber(readNumber(load[2])),
    },
    loadPerCorePercent: roundPercent((oneMinuteLoad / coreCount) * 100),
  };
}

function aggregateCpuTimes(cpus: CpuInfoLike[]): CpuTimeTotals {
  return cpus.reduce<CpuTimeTotals>((result, cpu) => {
    const times = cpu.times;
    result.total += times.user + times.nice + times.sys + times.idle + times.irq;
    result.idle += times.idle;
    return result;
  }, { total: 0, idle: 0 });
}

function cpuUsage(cpu: CpuInfoLike): number {
  const times = cpu.times;
  const total = times.user + times.nice + times.sys + times.idle + times.irq;
  if (total <= 0) {
    return 0;
  }
  return ((total - times.idle) / total) * 100;
}

function buildMemoryHealth(
  system: SystemReader,
  processReader: ProcessReader,
): ServerMemoryHealth {
  const totalBytes = Math.max(0, Math.trunc(system.totalmem()));
  const freeBytes = Math.max(0, Math.trunc(system.freemem()));
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const memory = processReader.memoryUsage();

  return {
    totalBytes,
    freeBytes,
    usedBytes,
    usedPercent: percent(usedBytes, totalBytes),
    process: {
      rssBytes: readInt(memory.rss),
      heapTotalBytes: readInt(memory.heapTotal),
      heapUsedBytes: readInt(memory.heapUsed),
      externalBytes: readInt(memory.external),
      arrayBuffersBytes: readInt(memory.arrayBuffers),
    },
  };
}

async function buildDiskHealth(
  input: BuildServerHealthInput,
  statfs: (targetPath: string) => Promise<StatFsLike>,
): Promise<ServerDiskHealth[]> {
  const paths = uniquePaths(
    input.diskPaths ?? [
      input.gateway.dataDir,
      input.gateway.appReleaseDirectory,
      ...input.gateway.allowedFilesystemRoots,
    ],
  );
  const results: ServerDiskHealth[] = [];
  const seenFilesystems = new Set<string>();
  for (const targetPath of paths) {
    const resolvedPath = path.resolve(targetPath);
    try {
      const stats = await statfs(resolvedPath);
      const filesystemKey = [
        String(stats.type ?? ""),
        String(stats.bsize),
        String(stats.blocks),
        String(stats.files ?? ""),
      ].join(":");
      if (seenFilesystems.has(filesystemKey)) {
        continue;
      }
      seenFilesystems.add(filesystemKey);
      results.push(diskFromStats(resolvedPath, stats));
    } catch (error) {
      results.push({
        path: resolvedPath,
        label: path.basename(resolvedPath) || resolvedPath,
        available: false,
        totalBytes: 0,
        freeBytes: 0,
        usedBytes: 0,
        usedPercent: 0,
        filesTotal: 0,
        filesFree: 0,
        filesUsedPercent: 0,
        error: error instanceof Error ? error.message : "statfs_failed",
      });
    }
  }
  return results;
}

function diskFromStats(targetPath: string, stats: StatFsLike): ServerDiskHealth {
  const blockSize = readInt(stats.bsize);
  const totalBlocks = readInt(stats.blocks);
  const freeBlocks = readInt(stats.bavail);
  const totalBytes = blockSize * totalBlocks;
  const freeBytes = blockSize * freeBlocks;
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const filesTotal = readInt(stats.files);
  const filesFree = readInt(stats.ffree);
  const filesUsed = Math.max(0, filesTotal - filesFree);

  return {
    path: targetPath,
    label: path.basename(targetPath) || targetPath,
    available: true,
    totalBytes,
    freeBytes,
    usedBytes,
    usedPercent: percent(usedBytes, totalBytes),
    filesTotal,
    filesFree,
    filesUsedPercent: percent(filesUsed, filesTotal),
  };
}

function buildRuntimeHealth(
  system: SystemReader,
  processReader: ProcessReader,
): ServerRuntimeHealth {
  return {
    pid: processReader.pid,
    nodeVersion: processReader.version,
    platform: processReader.platform,
    arch: processReader.arch,
    processUptimeSeconds: Math.max(0, Math.trunc(processReader.uptime())),
    systemUptimeSeconds: Math.max(0, Math.trunc(system.uptime())),
  };
}

function buildNetworkHealth(
  gateway: BuildServerHealthInput["gateway"],
  system: SystemReader,
): ServerNetworkHealth {
  const addresses: ServerNetworkHealth["addresses"] = [];
  for (const [name, entries] of Object.entries(system.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (!entry.address || entry.family !== "IPv4") {
        continue;
      }
      addresses.push({
        name,
        family: entry.family,
        address: entry.address,
        internal: entry.internal,
      });
    }
  }

  return {
    host: gateway.host,
    port: gateway.port,
    addresses: addresses.sort((left, right) => {
      if (left.internal !== right.internal) {
        return left.internal ? 1 : -1;
      }
      return left.name.localeCompare(right.name);
    }),
  };
}

async function buildLinuxHealth(
  platformName: NodeJS.Platform | string,
  readTextFile: (targetPath: string) => Promise<string>,
  readDirectory: (targetPath: string) => Promise<string[]>,
): Promise<ServerLinuxHealth | undefined> {
  if (platformName !== "linux" && platformName !== "openharmony") {
    return undefined;
  }

  const [meminfo, pressure, thermal, cgroup] = await Promise.all([
    readOptionalText("/proc/meminfo", readTextFile),
    readPressure(readTextFile),
    readThermal(readTextFile, readDirectory),
    readCgroup(readTextFile),
  ]);
  const swap = meminfo ? parseSwap(meminfo) : undefined;
  const health: ServerLinuxHealth = {};
  if (swap) {
    health.swap = swap;
  }
  if (Object.keys(pressure).length > 0) {
    health.pressure = pressure;
  }
  if (thermal.length > 0) {
    health.thermal = thermal;
  }
  if (Object.keys(cgroup).length > 0) {
    health.cgroup = cgroup;
  }
  return Object.keys(health).length > 0 ? health : undefined;
}

async function readPressure(
  readTextFile: (targetPath: string) => Promise<string>,
): Promise<Record<string, LinuxPressureSnapshot>> {
  const result: Record<string, LinuxPressureSnapshot> = {};
  for (const key of ["cpu", "memory", "io"]) {
    const text = await readOptionalText(`/proc/pressure/${key}`, readTextFile);
    const parsed = text ? parsePressure(text) : undefined;
    if (parsed) {
      result[key] = parsed;
    }
  }
  return result;
}

async function readThermal(
  readTextFile: (targetPath: string) => Promise<string>,
  readDirectory: (targetPath: string) => Promise<string[]>,
): Promise<NonNullable<ServerLinuxHealth["thermal"]>> {
  const root = "/sys/class/thermal";
  const names = await readOptionalDirectory(root, readDirectory);
  const rows: NonNullable<ServerLinuxHealth["thermal"]> = [];
  for (const name of names.slice(0, 16)) {
    if (!name.startsWith("thermal_zone")) {
      continue;
    }
    const zonePath = path.join(root, name);
    const rawTemp = await readOptionalText(path.join(zonePath, "temp"), readTextFile);
    if (!rawTemp) {
      continue;
    }
    const type = await readOptionalText(path.join(zonePath, "type"), readTextFile);
    const milliCelsius = Number.parseInt(rawTemp.trim(), 10);
    if (!Number.isFinite(milliCelsius)) {
      continue;
    }
    rows.push({
      name: type?.trim() || name,
      temperatureCelsius: Math.round(milliCelsius / 100) / 10,
    });
  }
  return rows;
}

async function readCgroup(
  readTextFile: (targetPath: string) => Promise<string>,
): Promise<NonNullable<ServerLinuxHealth["cgroup"]>> {
  const memoryMaxRaw = await readOptionalText(
    "/sys/fs/cgroup/memory.max",
    readTextFile,
  );
  const memoryCurrentRaw = await readOptionalText(
    "/sys/fs/cgroup/memory.current",
    readTextFile,
  );
  const cpuMaxRaw = await readOptionalText(
    "/sys/fs/cgroup/cpu.max",
    readTextFile,
  );
  const cgroup: NonNullable<ServerLinuxHealth["cgroup"]> = {};
  if (memoryMaxRaw && memoryMaxRaw.trim() !== "max") {
    cgroup.memoryMaxBytes = readInt(memoryMaxRaw.trim());
  }
  if (memoryCurrentRaw) {
    cgroup.memoryCurrentBytes = readInt(memoryCurrentRaw.trim());
  }
  if (cpuMaxRaw) {
    cgroup.cpuMax = cpuMaxRaw.trim();
  }
  return cgroup;
}

function parseSwap(text: string): NonNullable<ServerLinuxHealth["swap"]> | undefined {
  const values = parseMeminfo(text);
  const totalBytes = (values.get("SwapTotal") ?? 0) * BYTES_IN_KIB;
  const freeBytes = (values.get("SwapFree") ?? 0) * BYTES_IN_KIB;
  if (totalBytes <= 0) {
    return undefined;
  }
  return {
    totalBytes,
    freeBytes,
    usedPercent: percent(totalBytes - freeBytes, totalBytes),
  };
}

function parseMeminfo(text: string): Map<string, number> {
  const values = new Map<string, number>();
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)/.exec(line);
    if (!match) {
      continue;
    }
    values.set(match[1] ?? "", Number.parseInt(match[2] ?? "0", 10) || 0);
  }
  return values;
}

function parsePressure(text: string): LinuxPressureSnapshot | undefined {
  const result: LinuxPressureSnapshot = {};
  for (const line of text.split(/\r?\n/)) {
    const [kind, ...parts] = line.trim().split(/\s+/);
    if (kind !== "some" && kind !== "full") {
      continue;
    }
    const values = new Map<string, number>();
    for (const part of parts) {
      const [key, rawValue] = part.split("=");
      values.set(key ?? "", Number.parseFloat(rawValue ?? "0") || 0);
    }
    if (kind === "some") {
      result.someAvg10 = values.get("avg10");
      result.someAvg60 = values.get("avg60");
      result.someAvg300 = values.get("avg300");
    } else {
      result.fullAvg10 = values.get("avg10");
      result.fullAvg60 = values.get("avg60");
      result.fullAvg300 = values.get("avg300");
    }
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function cpuRisks(cpu: ServerCpuHealth): ServerHealthRisk[] {
  if (cpu.loadPerCorePercent >= CRITICAL_LOAD_PER_CORE_PERCENT) {
    return [{
      id: "cpu-critical",
      label: "CPU 高负载",
      tone: "risk",
      detail: `1 分钟负载约为核心数的 ${cpu.loadPerCorePercent}%。`,
    }];
  }
  if (cpu.loadPerCorePercent >= HIGH_LOAD_PER_CORE_PERCENT) {
    return [{
      id: "cpu-high",
      label: "CPU 负载偏高",
      tone: "attention",
      detail: `1 分钟负载约为核心数的 ${cpu.loadPerCorePercent}%。`,
    }];
  }
  return [];
}

function memoryRisks(memory: ServerMemoryHealth): ServerHealthRisk[] {
  if (memory.usedPercent >= CRITICAL_HIGH_MEMORY_PERCENT) {
    return [{
      id: "memory-critical",
      label: "内存压力高",
      tone: "risk",
      detail: `内存已使用 ${memory.usedPercent}%。`,
    }];
  }
  if (memory.usedPercent >= DEFAULT_HIGH_MEMORY_PERCENT) {
    return [{
      id: "memory-high",
      label: "内存压力偏高",
      tone: "attention",
      detail: `内存已使用 ${memory.usedPercent}%。`,
    }];
  }
  return [];
}

function diskRisks(disks: ServerDiskHealth[]): ServerHealthRisk[] {
  const risks: ServerHealthRisk[] = [];
  for (const disk of disks) {
    if (!disk.available) {
      risks.push({
        id: "disk-unavailable",
        label: "磁盘探针不可用",
        tone: "attention",
        detail: `${disk.path} 无法读取容量信息。`,
      });
      continue;
    }
    const freePercent = 100 - disk.usedPercent;
    if (freePercent <= CRITICAL_LOW_DISK_PERCENT) {
      risks.push({
        id: "disk-critical",
        label: "磁盘空间不足",
        tone: "risk",
        detail: `${disk.path} 剩余约 ${freePercent}%。`,
      });
    } else if (freePercent <= DEFAULT_LOW_DISK_PERCENT) {
      risks.push({
        id: "disk-low",
        label: "磁盘空间偏低",
        tone: "attention",
        detail: `${disk.path} 剩余约 ${freePercent}%。`,
      });
    }
  }
  return risks;
}

function linuxRisks(linux: ServerLinuxHealth | undefined): ServerHealthRisk[] {
  const risks: ServerHealthRisk[] = [];
  for (const thermal of linux?.thermal ?? []) {
    if (thermal.temperatureCelsius >= 85) {
      risks.push({
        id: "thermal-critical",
        label: "温度过高",
        tone: "risk",
        detail: `${thermal.name} ${thermal.temperatureCelsius}°C。`,
      });
    } else if (thermal.temperatureCelsius >= 75) {
      risks.push({
        id: "thermal-high",
        label: "温度偏高",
        tone: "attention",
        detail: `${thermal.name} ${thermal.temperatureCelsius}°C。`,
      });
    }
  }
  const memoryPressure = linux?.pressure?.memory;
  if ((memoryPressure?.someAvg10 ?? 0) >= 20) {
    risks.push({
      id: "memory-pressure",
      label: "内存等待偏高",
      tone: "attention",
      detail: `memory PSI avg10 ${memoryPressure?.someAvg10}。`,
    });
  }
  return risks;
}

function overallTone(
  risks: ServerHealthRisk[],
  degraded: boolean,
): ServerHealthTone {
  if (risks.some((risk) => risk.tone === "risk")) {
    return "risk";
  }
  if (degraded || risks.some((risk) => risk.tone === "attention")) {
    return "attention";
  }
  return "ok";
}

async function readOptionalText(
  targetPath: string,
  readTextFile: (targetPath: string) => Promise<string>,
): Promise<string | undefined> {
  try {
    return await readTextFile(targetPath);
  } catch {
    // Linux 探针在容器、macOS 或受限系统中可能不可读；这里只降级，不影响主接口。
    return undefined;
  }
}

async function readOptionalDirectory(
  targetPath: string,
  readDirectory: (targetPath: string) => Promise<string[]>,
): Promise<string[]> {
  try {
    return await readDirectory(targetPath);
  } catch {
    return [];
  }
}

async function readUtf8File(targetPath: string): Promise<string> {
  return fs.promises.readFile(targetPath, "utf8");
}

async function readDirNames(targetPath: string): Promise<string[]> {
  return fs.promises.readdir(targetPath);
}

function uniquePaths(paths: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of paths) {
    const trimmed = item.trim();
    if (!trimmed) {
      continue;
    }
    const resolved = path.resolve(trimmed);
    if (seen.has(resolved)) {
      continue;
    }
    seen.add(resolved);
    result.push(resolved);
  }
  return result;
}

function readInt(value: unknown): number {
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  return Math.max(0, Number.parseInt(value?.toString() ?? "", 10) || 0);
}

function readNumber(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function percent(value: number, total: number): number {
  if (total <= 0) {
    return 0;
  }
  return roundPercent((value / total) * 100);
}

function roundPercent(value: number): number {
  return Math.max(0, Math.round(value * 10) / 10);
}

function roundNumber(value: number): number {
  return Math.round(value * 100) / 100;
}
