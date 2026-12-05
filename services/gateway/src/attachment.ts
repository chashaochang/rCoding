import path from "node:path";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import mammoth from "mammoth";
import JSZip from "jszip";
import { XMLParser } from "fast-xml-parser";
import type { SessionAttachment, SessionType } from "./session.js";

export const MAX_ATTACHMENTS_PER_TURN = 5;
// 上传本身没有大小上限；仅自动解析/内联图片保留内存预算，大文件按路径交给 Agent。
export const MAX_INLINE_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const MAX_EXTRACTED_TEXT_CHARS = 500_000;

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const OFFICE_EXTRACTABLE_EXTENSIONS = new Set([".docx", ".xlsx"]);
const IMAGE_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);

export function sanitizeAttachmentFileName(fileName: string): string {
  const baseName = path.basename(fileName || "attachment");
  const cleaned = baseName
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\\/]/g, "-")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "attachment";
  }

  // 服务器端落盘文件名不需要保留超长原名，限制长度可以避免极端文件系统问题。
  return cleaned.slice(0, 120);
}

export function classifyAttachment(fileName: string, mimeType: string): SessionAttachment["kind"] {
  const extension = path.extname(fileName).toLowerCase();
  const normalizedMime = mimeType.trim().toLowerCase();

  // 只有原生图像通道支持的格式才作为图片。SVG、HEIC、未知 MIME 和无后缀文件
  // 均原样保存为普通附件，由 Agent 按路径读取，不再按文件类型拒绝上传。
  if (IMAGE_EXTENSIONS.has(extension)
    && (IMAGE_MIME_TYPES.has(normalizedMime) || normalizedMime === "application/octet-stream")) {
    return "image";
  }

  return "file";
}

export function assertAttachmentUploadAllowed(input: {
  originalName: string;
  mimeType: string;
  size: number;
}): SessionAttachment["kind"] {
  const safeName = sanitizeAttachmentFileName(input.originalName);
  return classifyAttachment(safeName, input.mimeType);
}

export function assertSessionAttachmentKindAllowed(
  sessionType: SessionType,
  kind: SessionAttachment["kind"],
): void {
  if (sessionType === "assistant" && kind !== "image") {
    throw new Error("assistant_attachment_type_unsupported");
  }
}

export function createAttachmentFileName(originalName: string): {
  id: string;
  safeName: string;
  storedName: string;
} {
  const id = `att_${randomUUID().replace(/-/g, "")}`;
  const safeName = sanitizeAttachmentFileName(originalName);
  return {
    id,
    safeName,
    storedName: `${id}-${safeName}`,
  };
}

export function ensurePathInside(parentPath: string, childPath: string): void {
  const relative = path.relative(parentPath, childPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("attachment_path_escape");
  }
}

export function attachmentPathsEqual(left: string, right: string): boolean {
  return path.resolve(left) === path.resolve(right)
    || (existsSync(left) && existsSync(right) && realpathSync(left) === realpathSync(right));
}

export function validateAttachmentMetadata(value: unknown): SessionAttachment {
  if (!value || typeof value !== "object") {
    throw new Error("invalid_attachment");
  }

  const record = value as Record<string, unknown>;
  const attachment: SessionAttachment = {
    id: requireString(record.id),
    originalName: requireString(record.originalName),
    mimeType: requireString(record.mimeType),
    size: requireNumber(record.size),
    kind: requireAttachmentKind(record.kind),
    relativePath: requireString(record.relativePath),
    absolutePath: requireString(record.absolutePath),
    extractedTextRelativePath: optionalString(record.extractedTextRelativePath),
    extractedTextAbsolutePath: optionalString(record.extractedTextAbsolutePath),
  };

  if (!/^\.rcod(?:ing|ex)\/attachments\//.test(attachment.relativePath)) {
    throw new Error("invalid_attachment_path");
  }

  return attachment;
}

export function parseAttachmentMetadataList(value: unknown): SessionAttachment[] {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw new Error("invalid_attachments");
  }

  if (value.length > MAX_ATTACHMENTS_PER_TURN) {
    throw new Error("too_many_attachments");
  }

  return value.map((item) => validateAttachmentMetadata(item));
}

export function buildAttachmentPromptSuffix(attachments: SessionAttachment[]): string {
  if (attachments.length === 0) {
    return "";
  }

  const lines = attachments.map((attachment) => {
    const sizeText = formatAttachmentSize(attachment.size);
    const extractedText = attachment.extractedTextRelativePath
      ? `；已抽取可读文本：${attachment.extractedTextRelativePath}`
      : "";
    return `- ${attachment.originalName}（${attachment.mimeType}，${sizeText}）：${attachment.relativePath}${extractedText}`;
  });

  return [
    "",
    "本轮附带了以下附件，请读取后作为上下文：",
    ...lines,
  ].join("\n");
}

export function canExtractOfficeText(attachment: SessionAttachment): boolean {
  return OFFICE_EXTRACTABLE_EXTENSIONS.has(path.extname(attachment.originalName).toLowerCase());
}

export async function withExtractedOfficeText(
  attachment: SessionAttachment,
): Promise<SessionAttachment> {
  if (!canExtractOfficeText(attachment) || attachment.size > MAX_INLINE_ATTACHMENT_BYTES) {
    return attachment;
  }

  try {
    return await extractOfficeAttachmentText(attachment);
  } catch (error) {
    // 自动抽取只是阅读辅助；加密、损坏或不兼容的 Office 文件仍应上传成功，
    // 让 Agent 可以继续处理原始字节。日志不包含文件正文或完整解析异常。
    console.warn("[attachment] Office 文本未自动提取，保留原文件", {
      attachmentId: attachment.id.slice(0, 80),
      extension: path.extname(attachment.originalName).toLowerCase(),
      errorType: error instanceof Error ? error.name.slice(0, 80) : "unknown",
    });
    return attachment;
  }
}

async function extractOfficeAttachmentText(
  attachment: SessionAttachment,
): Promise<SessionAttachment> {
  const extension = path.extname(attachment.originalName).toLowerCase();
  const extractedText = extension === ".docx"
    ? await extractDocxText(attachment.absolutePath)
    : await extractXlsxText(attachment.absolutePath);
  const normalizedText = extractedText.trim();
  if (!normalizedText) {
    return attachment;
  }

  const outputAbsolutePath = `${attachment.absolutePath}.extracted.txt`;
  const outputRelativePath = `${attachment.relativePath}.extracted.txt`;
  const header = [
    `# ${attachment.originalName} 抽取文本`,
    "",
    "该文件由 rCoding Gateway 从 Office 附件自动抽取，供 agent 快速读取。原始文件路径仍保留在同一轮附件列表中。",
    "",
  ].join("\n");

  await fs.writeFile(outputAbsolutePath, `${header}${truncateExtractedText(normalizedText)}\n`, "utf-8");

  return {
    ...attachment,
    extractedTextRelativePath: outputRelativePath,
    extractedTextAbsolutePath: outputAbsolutePath,
  };
}

async function extractDocxText(filePath: string): Promise<string> {
  const result = await mammoth.extractRawText({ path: filePath });
  return result.value;
}

async function extractXlsxText(filePath: string): Promise<string> {
  const buffer = await fs.readFile(filePath);
  const zip = await JSZip.loadAsync(buffer);
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
  });

  const sharedStrings = await readSharedStrings(zip, parser);
  const sheets = await readWorkbookSheets(zip, parser);
  const parts: string[] = [];

  for (const sheet of sheets) {
    const sheetFile = zip.file(sheet.path);
    if (!sheetFile) {
      continue;
    }

    const xml = await sheetFile.async("string");
    const parsed = parser.parse(xml);
    const rows = toArray(parsed?.worksheet?.sheetData?.row);
    parts.push(`## ${sheet.name}`);

    for (const row of rows) {
      const cells = toArray(row?.c);
      const values = cells.map((cell) => readCellValue(cell, sharedStrings));
      if (values.some((value) => value.trim().length > 0)) {
        parts.push(values.join("\t"));
      }
    }

    parts.push("");
  }

  return parts.join("\n");
}

async function readSharedStrings(zip: JSZip, parser: XMLParser): Promise<string[]> {
  const file = zip.file("xl/sharedStrings.xml");
  if (!file) {
    return [];
  }

  const parsed = parser.parse(await file.async("string"));
  return toArray(parsed?.sst?.si).map((item) => extractRichText(item));
}

async function readWorkbookSheets(
  zip: JSZip,
  parser: XMLParser,
): Promise<Array<{ name: string; path: string }>> {
  const workbookFile = zip.file("xl/workbook.xml");
  const relationshipFile = zip.file("xl/_rels/workbook.xml.rels");
  if (!workbookFile || !relationshipFile) {
    return [];
  }

  const workbook = parser.parse(await workbookFile.async("string"));
  const relationships = parser.parse(await relationshipFile.async("string"));
  const relationById = new Map<string, string>();

  for (const relationship of toArray(relationships?.Relationships?.Relationship)) {
    const id = String(relationship?.["@_Id"] ?? "");
    const target = String(relationship?.["@_Target"] ?? "");
    if (id && target) {
      relationById.set(id, target.startsWith("/") ? target.slice(1) : path.posix.join("xl", target));
    }
  }

  return toArray(workbook?.workbook?.sheets?.sheet)
    .map((sheet, index) => {
      const name = String(sheet?.["@_name"] ?? `Sheet${index + 1}`);
      const relationId = String(sheet?.["@_r:id"] ?? "");
      const target = relationById.get(relationId);
      return target ? { name, path: target } : undefined;
    })
    .filter((item): item is { name: string; path: string } => Boolean(item));
}

function readCellValue(cell: unknown, sharedStrings: string[]): string {
  const record = cell as Record<string, unknown> | undefined;
  if (!record) {
    return "";
  }

  const cellType = String(record["@_t"] ?? "");
  if (cellType === "s") {
    const index = Number(record.v ?? -1);
    return Number.isInteger(index) ? sharedStrings[index] ?? "" : "";
  }

  if (cellType === "inlineStr") {
    return extractRichText(record.is);
  }

  const rawValue = record.v;
  return rawValue == null ? "" : String(rawValue);
}

function extractRichText(value: unknown): string {
  const record = value as Record<string, unknown> | undefined;
  if (!record) {
    return "";
  }

  if (record.t != null) {
    return readTextValue(record.t);
  }

  return toArray(record.r)
    .map((run) => readTextValue((run as Record<string, unknown> | undefined)?.t))
    .join("");
}

function readTextValue(value: unknown): string {
  if (value == null) {
    return "";
  }

  if (typeof value === "object") {
    return String((value as Record<string, unknown>)["#text"] ?? "");
  }

  return String(value);
}

function toArray<T = unknown>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }

  return Array.isArray(value) ? value : [value];
}

function truncateExtractedText(value: string): string {
  if (value.length <= MAX_EXTRACTED_TEXT_CHARS) {
    return value;
  }

  return `${value.slice(0, MAX_EXTRACTED_TEXT_CHARS)}\n\n[内容过长，已截断到 ${MAX_EXTRACTED_TEXT_CHARS} 字符]`;
}

export function appendAttachmentPrompt(prompt: string, attachments: SessionAttachment[]): string {
  const suffix = buildAttachmentPromptSuffix(attachments);
  if (!suffix) {
    return prompt;
  }

  return `${prompt.trimEnd()}\n${suffix}`;
}

function formatAttachmentSize(size: number): string {
  if (size < 1024) {
    return `${size} B`;
  }

  if (size < 1024 * 1024) {
    return `${Math.round(size / 1024)} KB`;
  }

  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

function requireString(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("invalid_attachment");
  }

  return value;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return requireString(value);
}

function requireNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("invalid_attachment");
  }

  return value;
}

function requireAttachmentKind(value: unknown): SessionAttachment["kind"] {
  if (value === "image" || value === "file") {
    return value;
  }

  throw new Error("invalid_attachment");
}
