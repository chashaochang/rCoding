import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CodexSkillReference } from "./codex-app-server-client.js";
import type { SessionType } from "./session.js";

const SCHEDULE_TERMS =
  /(?:定时任务|定时|计划任务|周期任务|日程提醒|提醒我|每天|每日|每周|每月|定期|周期性|heartbeat|scheduled?\s+tasks?|schedules?|reminders?)/iu;
const MANAGEMENT_TERMS =
  /(?:创建|新建|添加|设置|安排|帮我|给我|查看|列出|修改|更新|暂停|恢复|删除|取消|执行|运行|检查|巡检|搜索|整理|汇总|提醒|推送|发送|通知|create|add|set\s+up|schedule|list|show|update|pause|resume|delete|cancel|run|check|search|summarize|remind|notify|send)/iu;
const RCODEX_OWNERSHIP_TERMS =
  /(?:r\s*codex|ilink|微信通知|飞书|feishu|telegram|\btg\b)/iu;

const RCODEX_SCHEDULE_DEVELOPER_INSTRUCTIONS = [
  "本轮涉及 rCodex Gateway 自有定时任务，不是 OpenAI、ChatGPT 或 Codex 官方 Scheduled Tasks。",
  "优先使用内建 rcodex_schedule；不要调用 openai-docs，也不要用 shell、正文 JSON 或系统 cron 代替。",
  "查询可以直接执行；创建、修改、暂停、恢复、删除和立即执行只能生成待用户确认的草稿。",
].join("\n");

function defaultSkillPath(): string {
  return path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "runtime-skills",
    "rcodex-schedule",
    "SKILL.md",
  );
}

export function shouldUseRcodexScheduleSkill(
  sessionType: SessionType,
  prompt: string,
): boolean {
  const normalized = prompt.trim();
  if (
    !normalized
    || !SCHEDULE_TERMS.test(normalized)
    || !MANAGEMENT_TERMS.test(normalized)
  ) {
    return false;
  }
  return sessionType === "assistant" || RCODEX_OWNERSHIP_TERMS.test(normalized);
}

export function resolveRcodexScheduleSkill(
  sessionType: SessionType,
  prompt: string,
): CodexSkillReference | undefined {
  if (!shouldUseRcodexScheduleSkill(sessionType, prompt)) {
    return undefined;
  }
  return {
    name: "rcodex-schedule",
    path: defaultSkillPath(),
  };
}

export function rcodexScheduleDeveloperInstructions(
  sessionType: SessionType,
  prompt: string,
): string | undefined {
  return shouldUseRcodexScheduleSkill(sessionType, prompt)
    ? RCODEX_SCHEDULE_DEVELOPER_INSTRUCTIONS
    : undefined;
}
