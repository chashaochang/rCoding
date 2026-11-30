export const SESSION_FILE_DOWNLOAD_CHUNK_BYTES = 4 * 1024 * 1024;

function checkCancelled(signal) {
  if (signal?.aborted) throw new DOMException("下载已取消", "AbortError");
}

function reportProgress(onProgress, receivedBytes, totalBytes) {
  if (typeof onProgress !== "function") return;
  const percent = totalBytes === null
    ? null
    : totalBytes === 0
      ? 100
      : Math.min(100, Math.max(0, (receivedBytes / totalBytes) * 100));
  onProgress({ receivedBytes, totalBytes, percent });
}

export async function downloadFileInChunks(request, path, { signal, writable, onProgress } = {}) {
  let offset = 0;
  let total = null;
  let etag = null;
  const parts = [];
  try {
    do {
      checkCancelled(signal);
      const response = await request(path, {
        signal,
        headers: {
          Range: `bytes=${offset}-${offset + SESSION_FILE_DOWNLOAD_CHUNK_BYTES - 1}`,
          ...(etag ? { "If-Match": etag } : {}),
        },
      });
      checkCancelled(signal);
      if (response.status === 416 && offset === 0 && response.headers.get("content-range") === "bytes */0") {
        await response.body?.cancel();
        total = 0;
        reportProgress(onProgress, 0, total);
        break;
      }
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.message || "下载文件失败");
      }
      const receivedEtag = response.headers.get("etag");
      let expectedLength = null;
      if (response.status === 206) {
        const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
        const start = Number(match?.[1]);
        const end = Number(match?.[2]);
        const size = Number(match?.[3]);
        if (!match || ![start, end, size].every(Number.isSafeInteger) || start !== offset || size <= end || end !== Math.min(offset + SESSION_FILE_DOWNLOAD_CHUNK_BYTES, size) - 1 || (total !== null && total !== size) || !receivedEtag || (etag && etag !== receivedEtag)) {
          await response.body?.cancel();
          throw new Error("文件已变化或下载响应无效，请重新下载。");
        }
        total = size;
        etag = receivedEtag;
        expectedLength = end - start + 1;
      } else if (response.status === 200 && offset === 0) {
        // 兼容旧 Gateway 的完整响应；同样按网络流保存，不在 JS 堆中累积 ArrayBuffer。
        const length = response.headers.get("content-length");
        expectedLength = length === null ? null : Number(length);
        if (expectedLength !== null && (!Number.isSafeInteger(expectedLength) || expectedLength < 0)) {
          await response.body?.cancel();
          throw new Error("下载响应无效，请重新下载。");
        }
        total = expectedLength;
      } else {
        await response.body?.cancel();
        throw new Error("文件已变化或下载响应无效，请重新下载。");
      }
      reportProgress(onProgress, offset, total);
      let received = 0;
      const reader = response.body?.getReader();
      if (!reader) throw new Error("下载响应无效，请重新下载。");
      try {
        while (true) {
          checkCancelled(signal);
          const { done, value } = await reader.read();
          if (done) break;
          received += value.byteLength;
          if (expectedLength !== null && received > expectedLength) throw new Error("文件下载不完整，请重试。");
          reportProgress(onProgress, offset + received, total);
          if (writable) {
            await writable.write(value);
          } else {
            // 兼容浏览器由 Blob 管理下载数据；只在流式保存分支保证固定内存占用。
            parts.push(new Blob([value]));
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
      if (expectedLength !== null && received !== expectedLength) throw new Error("文件下载不完整，请重试。");
      offset += received;
      if (response.status === 200 && total === null) total = offset;
      reportProgress(onProgress, offset, total);
    } while (offset < total);
    checkCancelled(signal);
    if (writable) {
      await writable.close();
      return null;
    }
    return new Blob(parts, { type: "application/octet-stream" });
  } catch (error) {
    await writable?.abort().catch(() => {});
    throw error;
  }
}
