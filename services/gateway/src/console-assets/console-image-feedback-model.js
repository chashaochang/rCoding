export const MAX_FEEDBACK_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_FEEDBACK_PIXELS = 24_000_000;
export const MAX_FEEDBACK_NOTE = 2000;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function assertFeedbackImage(image) {
  if (!image?.blob?.size || image.blob.size > MAX_FEEDBACK_IMAGE_BYTES) throw new Error("图片超过 10 MiB，无法添加反馈。");
  if (!/^image\/(png|jpeg|gif|webp|avif|bmp)$/i.test(image.blob.type)) throw new Error("该图片格式暂不支持反馈。");
  if (![image.width, image.height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384)
    || image.width * image.height > MAX_FEEDBACK_PIXELS) throw new Error("图片尺寸过大，无法添加反馈。");
}

export function regionFromPoints(start, end, width, height) {
  if (![start?.x, start?.y, end?.x, end?.y, width, height].every(Number.isFinite) || width < 1 || height < 1) return null;
  const x = Math.floor(clamp(Math.min(start.x, end.x), 0, 1) * width);
  const y = Math.floor(clamp(Math.min(start.y, end.y), 0, 1) * height);
  const right = Math.ceil(clamp(Math.max(start.x, end.x), 0, 1) * width);
  const bottom = Math.ceil(clamp(Math.max(start.y, end.y), 0, 1) * height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export function adjustImageRegion(region, key, resize, width, height) {
  const next = { ...region };
  const dx = key === "ArrowLeft" ? -5 : key === "ArrowRight" ? 5 : 0;
  const dy = key === "ArrowUp" ? -5 : key === "ArrowDown" ? 5 : 0;
  if (resize) {
    next.width = clamp(next.width + dx, 1, width - next.x);
    next.height = clamp(next.height + dy, 1, height - next.y);
  } else {
    next.x = clamp(next.x + dx, 0, width - next.width);
    next.y = clamp(next.y + dy, 0, height - next.height);
  }
  return next;
}

export function comparisonSize(target, reference = null) {
  return { width: Math.max(target.width, reference?.width || 0), height: Math.max(target.height, reference?.height || 0) };
}

export function validateFeedbackCapacity(ordinaryCount, feedbackCount) {
  if (ordinaryCount + feedbackCount > 5) throw new Error("最多添加 5 个附件，请先移除部分附件再添加图片反馈。");
}

function imageSource(source = {}) {
  // 来源只用于解释截图，不复用为文件读取授权；保存会话图片的已解析身份，避免带入外站查询凭据。
  return Object.fromEntries(["path", "worktreePath", "href", "messageId", "turnId"].filter((key) => source[key])
    .map((key) => [key, String(source[key]).slice(0, 2048)]));
}

async function snapshot(image, name) {
  assertFeedbackImage(image);
  const extension = image.blob.type.split("/")[1].replace("jpeg", "jpg");
  const file = new File([image.blob], `${name}.${extension}`, { type: image.blob.type });
  // 非安全HTTP上下文可能没有Web Crypto，随机快照文件名和附件副本仍提供独立版本身份。
  const hash = globalThis.crypto?.subtle
    ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())))
      .map((n) => n.toString(16).padStart(2, "0")).join("") : undefined;
  return { file, metadata: { file: file.name, width: image.width, height: image.height,
    sha256: hash, source: imageSource(image.source) } };
}

export async function createImageFeedbackDraft({ sessionId, target, reference = null, region = null,
  note, annotatedBlob = null, id = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}` }) {
  const feedback = String(note || "").trim();
  if (!sessionId || !feedback || feedback.length > MAX_FEEDBACK_NOTE) throw new Error("请填写反馈，最多 2000 字。");
  assertFeedbackImage(target);
  if (region && (![region.x, region.y, region.width, region.height].every(Number.isInteger)
    || region.x < 0 || region.y < 0 || region.width < 1 || region.height < 1
    || region.x + region.width > target.width || region.y + region.height > target.height
    || !annotatedBlob?.size || annotatedBlob.size > MAX_FEEDBACK_IMAGE_BYTES)) throw new Error("标注区域无效，请重新框选。");
  const prefix = `image-feedback-${String(id).replace(/[^a-z0-9-]/gi, "").slice(0, 64)}`;
  const current = await snapshot(target, `${prefix}-current`);
  const before = reference ? await snapshot(reference, `${prefix}-reference`) : null;
  const files = [current.file, ...(before ? [before.file] : [])];
  if (region) files.push(new File([annotatedBlob], `${prefix}-marked.${annotatedBlob.type === "image/jpeg" ? "jpg" : "png"}`, { type: annotatedBlob.type }));
  const metadata = { version: 1, id, sessionId, target: current.metadata, reference: before?.metadata || null,
    region: region ? { ...region } : null, markedFile: region ? files.at(-1).name : null };
  return { id, sessionId, note: feedback, files, metadata };
}

export function imageFeedbackSubmission(prompt, feedback, sessionId) {
  if (!feedback) return { prompt, files: [] };
  if (feedback.sessionId !== sessionId) throw new Error("图片反馈所属会话已改变，请重新添加。");
  const content = `图片反馈：\n${feedback.note}\n\n${feedback.metadata.region
    ? "请根据当前原图和标注图中的矩形区域修改；坐标使用当前原图像素。" : "请根据当前原图修改。"}`
    + (feedback.metadata.reference ? "参考图用于对照。" : "")
    + `\n图片副本与来源：\n\`\`\`json\n${JSON.stringify(feedback.metadata, null, 2)}\n\`\`\``;
  return { prompt: prompt ? `${prompt}\n\n${content}` : content, files: feedback.files };
}
