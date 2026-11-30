export const MAX_MARKDOWN_DATA_IMAGE_BYTES = 10 * 1024 * 1024;

const supportedMimeTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

function matchesImageSignature(encoded, mimeType) {
  try {
    const prefixLength = Math.min(encoded.length, 24);
    const prefix = atob(encoded.slice(0, prefixLength));
    const bytes = Array.from(prefix, (character) => character.charCodeAt(0));
    if (mimeType === "image/png") {
      return bytes.length >= 8
        && bytes.slice(0, 8).every((value, index) =>
          value === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index]);
    }
    if (mimeType === "image/jpeg") {
      return bytes.length >= 3
        && bytes[0] === 0xff
        && bytes[1] === 0xd8
        && bytes[2] === 0xff;
    }
    if (mimeType === "image/gif") {
      return prefix.startsWith("GIF87a") || prefix.startsWith("GIF89a");
    }
    if (mimeType === "image/webp") {
      return prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WEBP";
    }
  } catch {
    return false;
  }
  return false;
}

export function safeMarkdownDataImage(value) {
  const normalized = String(value || "").trim();
  const match = normalized.match(
    /^data:(image\/(?:png|jpe?g|gif|webp));base64,([A-Za-z0-9+/]*={0,2})$/i,
  );
  if (!match) {
    return "";
  }
  // 模型常输出非标准的 image/jpg，按 image/jpeg 处理并在返回值里规范化。
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const encoded = match[2];
  const maxEncodedLength = Math.ceil(MAX_MARKDOWN_DATA_IMAGE_BYTES / 3) * 4;
  if (
    !supportedMimeTypes.has(mimeType)
    || !encoded
    || encoded.length > maxEncodedLength
    || encoded.length % 4 !== 0
  ) {
    return "";
  }
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  const decodedLength = (encoded.length / 4) * 3 - padding;
  if (
    decodedLength <= 0
    || decodedLength > MAX_MARKDOWN_DATA_IMAGE_BYTES
    || !matchesImageSignature(encoded, mimeType)
  ) {
    return "";
  }
  return `data:${mimeType};base64,${encoded}`;
}

export function sessionMarkdownImageProxyPath(sessionId, relativePath, worktreePath = "") {
  const params = new URLSearchParams({ path: relativePath });
  if (worktreePath) params.set("worktreePath", worktreePath);
  return `/sessions/${encodeURIComponent(sessionId)}/images?${params.toString()}`;
}
