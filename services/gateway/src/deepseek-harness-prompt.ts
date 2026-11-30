import fs from "node:fs/promises";
import path from "node:path";
import {
  MAX_INLINE_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_TURN,
} from "./attachment.js";
import type {
  SessionAttachment,
  SessionPermissionMode,
} from "./session.js";

export type DeepSeekHarnessImageMediaType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif";

export type DeepSeekHarnessPromptPart =
  | { type: "text"; text: string }
  | {
      type: "image";
      mediaType: DeepSeekHarnessImageMediaType;
      data: string;
      name?: string;
    };

export function deepSeekHarnessPermissionPreset(
  permissionMode: SessionPermissionMode | undefined,
): "workspace-write" | "danger-full-access" {
  return permissionMode === "full" ? "danger-full-access" : "workspace-write";
}

export function withDeepSeekHarnessSkillGesture(
  prompt: string,
  skillName: string | undefined,
): string {
  const normalizedSkill = skillName?.trim();
  return normalizedSkill ? `/${normalizedSkill}\n\n${prompt}` : prompt;
}

export function deepSeekHarnessSkillExists(
  value: unknown,
  skillName: string,
): boolean {
  const record = asRecord(value);
  const skills = Array.isArray(record?.skills) ? record.skills : [];
  const normalizedSkill = skillName.trim();
  return Boolean(normalizedSkill) && skills.some((skill) => {
    const name = asRecord(skill)?.name;
    return typeof name === "string" && name.trim() === normalizedSkill;
  });
}

/**
 * 普通文件继续通过提示词中的工作区相对路径交给 Agent 读取；只有 Harness 浏览器
 * 协议支持的栅格图片进入 Base64 内容块。读取前后都校验数量和字节数，避免元数据
 * 与磁盘内容漂移造成请求体无界增长。
 */
export async function buildDeepSeekHarnessPromptContent(
  prompt: string,
  attachments: SessionAttachment[],
): Promise<DeepSeekHarnessPromptPart[]> {
  if (attachments.length > MAX_ATTACHMENTS_PER_TURN) {
    throw new Error("too_many_attachments");
  }

  const content: DeepSeekHarnessPromptPart[] = [{ type: "text", text: prompt }];
  for (const attachment of attachments) {
    if (attachment.kind !== "image") continue;
    // 兼容旧客户端标为 image 的大文件：提示词已附路径，不将其整文件读入内存。
    if (attachment.size > MAX_INLINE_ATTACHMENT_BYTES) continue;
    if (attachment.size <= 0) throw new Error("attachment_size_mismatch");
    const mediaType = deepSeekHarnessImageMediaType(attachment);
    if (!mediaType) {
      throw new Error("unsupported_attachment_type");
    }
    const stat = await fs.stat(attachment.absolutePath);
    if (stat.size !== attachment.size) throw new Error("attachment_size_mismatch");
    const bytes = await fs.readFile(attachment.absolutePath);
    if (bytes.byteLength !== attachment.size) {
      throw new Error("attachment_size_mismatch");
    }
    content.push({
      type: "image",
      mediaType,
      data: bytes.toString("base64"),
      ...(attachment.originalName.trim()
        ? { name: attachment.originalName.trim().slice(0, 120) }
        : {}),
    });
  }
  return content;
}

function deepSeekHarnessImageMediaType(
  attachment: SessionAttachment,
): DeepSeekHarnessImageMediaType | undefined {
  const mimeType = attachment.mimeType.trim().toLowerCase();
  if (
    mimeType === "image/png"
    || mimeType === "image/jpeg"
    || mimeType === "image/webp"
    || mimeType === "image/gif"
  ) {
    return mimeType;
  }
  if (mimeType !== "application/octet-stream") return undefined;
  switch (path.extname(attachment.originalName).toLowerCase()) {
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    default:
      return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}
