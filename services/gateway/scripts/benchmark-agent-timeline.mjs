import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { monitorEventLoopDelay, performance } from "node:perf_hooks";
import { AgentTimelineStore, resolveAgentTimelineSessionPaths } from "../src/agent-timeline-store.ts";

// 合成数据只写入 mkdtemp 目录，不读取或改写真实会话。
const root = await fs.mkdtemp(path.join(os.tmpdir(), "rcoding-timeline-benchmark-"));
const total = Math.min(100_000, Math.max(1, Number(process.argv[2]) || 100_000));
const delay = monitorEventLoopDelay({ resolution: 10 });
const store = new AgentTimelineStore(root, {
  maxCacheBytes: 4 * 1024 * 1024,
  // 小阈值等价制造多个生产分段，避免基准产生数百 MB 临时数据。
  maxSegmentBytes: 16 * 1024 * 1024,
});
const baselineRss = process.memoryUsage().rss;
let peakRss = baselineRss;
const sampler = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 20);
delay.enable();
const start = performance.now();

try {
  for (let sequence = 1; sequence <= total; sequence++) {
    store.append({ sessionId: "benchmark", sequence, item: {
      itemId: `item-${sequence}`,
      sessionId: "benchmark",
      turnId: `turn-${Math.ceil(sequence / 20)}`,
      kind: "assistant-message",
      text: "新闻分析和代码检查。".repeat(20),
      status: "completed",
      firstSequence: sequence,
      lastSequence: sequence,
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: "2026-09-07T00:00:00.000Z",
    } }, { terminal: true });
    if (sequence % 512 === 0) await store.flush("benchmark");
  }
  await store.flush("benchmark");

  const beforeStreamingBytes = store.stats().writtenBytes;
  let streamingText = "";
  const streamingUpdates = 2_000;
  for (let sequence = 1; sequence <= streamingUpdates; sequence++) {
    streamingText += "持续增量正文。".repeat(8);
    const preview = Buffer.byteLength(streamingText, "utf8") <= 64 * 1024
      ? streamingText
      : `${streamingText.slice(0, 10_000)}\n… 内容过长，已转存 …\n${streamingText.slice(-10_000)}`;
    const totalBytes = Buffer.byteLength(streamingText, "utf8");
    store.append({ sessionId: "streaming", sequence, item: {
      itemId: "streaming-item",
      sessionId: "streaming",
      turnId: "streaming-turn",
      kind: "reasoning",
      text: preview,
      status: sequence === streamingUpdates ? "completed" : "streaming",
      contentRefs: { text: { contentRef: "benchmark-content", totalBytes,
        retainedBytes: totalBytes, omittedBytes: 0 } },
      firstSequence: 1,
      lastSequence: sequence,
      createdAt: "2026-09-07T00:00:00.000Z",
      updatedAt: new Date(Date.UTC(2026, 8, 7, 0, 0, 0, sequence)).toISOString(),
    } }, { terminal: sequence === streamingUpdates });
    // 贴近真实流式事件节奏，让事件循环延迟反映单批处理而非人为同步死循环。
    if (sequence % 64 === 0) await new Promise((resolve) => setImmediate(resolve));
  }
  await store.flush("streaming");
  const stats = store.stats();
  const streamingWrittenBytes = stats.writtenBytes - beforeStreamingBytes;
  const streamingLogicalBytes = Buffer.byteLength(streamingText, "utf8");

  const segmentDirectory = path.join(resolveAgentTimelineSessionPaths(root, "benchmark").directoryPath, "segments");
  const segmentCount = (await fs.readdir(segmentDirectory)).filter((name) => name.endsWith(".jsonl")).length;
  if (segmentCount < 3) throw new Error(`分段轮转验证失败: ${segmentCount}`);
  if (streamingWrittenBytes >= streamingLogicalBytes * 8) {
    throw new Error(`流式写放大超限: ${streamingWrittenBytes}/${streamingLogicalBytes}`);
  }

  await store.close();
  const cold = new AgentTimelineStore(root, { maxCacheBytes: 4 * 1024 * 1024, maxSegmentBytes: 16 * 1024 * 1024 });
  const coldStartedAt = performance.now();
  const latest = cold.latest("benchmark", 100);
  const coldLatestMs = performance.now() - coldStartedAt;
  const latestStats = cold.stats();
  if (latest.length !== Math.min(total, 100)) throw new Error(`最近窗口数量异常: ${latest.length}`);
  if (latestStats.readSegments > 3) throw new Error(`最近窗口读取分段超限: ${latestStats.readSegments}`);

  const earlierStartedAt = performance.now();
  const earliest = cold.before("benchmark", Math.min(total + 1, 101), 100);
  const earlierMs = performance.now() - earlierStartedAt;
  if (total >= 100 && earliest[0]?.firstSequence !== 1) throw new Error("向前分页完整性验证失败");

  console.log(JSON.stringify({
    total,
    elapsedMs: Math.round(performance.now() - start),
    segmentCount,
    cache: stats,
    streaming: {
      updates: streamingUpdates,
      logicalBytes: streamingLogicalBytes,
      writtenBytes: streamingWrittenBytes,
      amplification: Number((streamingWrittenBytes / streamingLogicalBytes).toFixed(2)),
    },
    memory: { baselineRss, peakRss, deltaRss: peakRss - baselineRss },
    coldLatest: {
      elapsedMs: Number(coldLatestMs.toFixed(2)),
      count: latest.length,
      readSegments: latestStats.readSegments,
      readBytes: latestStats.readBytes,
    },
    explicitEarlierPage: {
      elapsedMs: Number(earlierMs.toFixed(2)),
      count: earliest.length,
      cumulativeReadSegments: cold.stats().readSegments,
      cumulativeReadBytes: cold.stats().readBytes,
    },
    eventLoopP99Ms: Number((delay.percentile(99) / 1e6).toFixed(2)),
    eventLoopMaxMs: Number((delay.max / 1e6).toFixed(2)),
  }, null, 2));
  await cold.close();
} finally {
  clearInterval(sampler);
  delay.disable();
  try { await store.close(); } catch {}
  await fs.rm(root, { recursive: true, force: true });
}
