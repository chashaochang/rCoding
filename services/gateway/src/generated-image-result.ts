import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const MAX_GENERATED_IMAGES_PER_TURN = 8;
export const MAX_GENERATED_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_DIRECT_GENERATED_IMAGE_BYTES = 12 * 1024 * 1024;

export type GeneratedImageMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/gif"
  | "image/webp";

export interface GeneratedImageResult {
  bytes: Buffer;
  sha256: string;
  mimeType: GeneratedImageMimeType;
  extension: ".png" | ".jpg" | ".gif" | ".webp";
  byteSize: number;
}

export interface PersistedGeneratedImageResult {
  absolutePath: string;
  relativePath: string;
}

function detectImageType(
  bytes: Buffer,
): Pick<GeneratedImageResult, "mimeType" | "extension"> | undefined {
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    )
  ) {
    return { mimeType: "image/png", extension: ".png" };
  }

  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { mimeType: "image/jpeg", extension: ".jpg" };
  }

  if (
    bytes.length >= 6 &&
    (bytes.subarray(0, 6).toString("ascii") === "GIF87a" ||
      bytes.subarray(0, 6).toString("ascii") === "GIF89a")
  ) {
    return { mimeType: "image/gif", extension: ".gif" };
  }

  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { mimeType: "image/webp", extension: ".webp" };
  }

  return undefined;
}

export function parseGeneratedImageBase64(
  value: unknown,
): GeneratedImageResult | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  const maxEncodedLength = Math.ceil(MAX_GENERATED_IMAGE_BYTES / 3) * 4;
  if (
    normalized.length === 0 ||
    normalized.length > maxEncodedLength ||
    normalized.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/u.test(normalized)
  ) {
    return undefined;
  }

  const bytes = Buffer.from(normalized, "base64");
  if (bytes.length === 0 || bytes.length > MAX_GENERATED_IMAGE_BYTES) {
    return undefined;
  }

  const imageType = detectImageType(bytes);
  if (!imageType) {
    return undefined;
  }

  return {
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    mimeType: imageType.mimeType,
    extension: imageType.extension,
    byteSize: bytes.length,
  };
}

function safeSessionDirectoryName(sessionId: string): string {
  const normalized = sessionId.trim().replace(/[^A-Za-z0-9_-]+/gu, "-");
  return normalized || "session";
}

function toPosixPath(input: string): string {
  return input.split(path.sep).join(path.posix.sep);
}

export function persistGeneratedImageResult(input: {
  workspacePath: string;
  sessionId: string;
  result: GeneratedImageResult;
}): PersistedGeneratedImageResult {
  const relativePath = path.join(
    ".rcoding",
    "generated-images",
    safeSessionDirectoryName(input.sessionId),
    `${input.result.sha256}${input.result.extension}`,
  );
  const absolutePath = path.resolve(input.workspacePath, relativePath);
  const directory = path.dirname(absolutePath);
  fs.mkdirSync(directory, { recursive: true });

  if (!fs.existsSync(absolutePath)) {
    const temporaryPath = path.join(
      directory,
      `.${input.result.sha256}-${process.pid}-${randomUUID()}.tmp`,
    );
    try {
      fs.writeFileSync(temporaryPath, input.result.bytes, { flag: "wx" });
      fs.renameSync(temporaryPath, absolutePath);
    } finally {
      fs.rmSync(temporaryPath, { force: true });
    }
  }

  return {
    absolutePath,
    relativePath: toPosixPath(relativePath),
  };
}
