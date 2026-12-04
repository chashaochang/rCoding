import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveRcodingScheduleSkill,
  rcodingScheduleDeveloperInstructions,
  shouldUseRcodingScheduleSkill,
} from "./schedule-skill-policy.js";

test("日常助手只在明确管理计划或提醒时使用内建 Skill", () => {
  assert.equal(
    shouldUseRcodingScheduleSkill("assistant", "每天早上九点给我发 AI 新闻"),
    true,
  );
  assert.equal(
    shouldUseRcodingScheduleSkill("assistant", "帮我查看已有的定时任务"),
    true,
  );
  assert.equal(shouldUseRcodingScheduleSkill("assistant", "什么是 cron"), false);
  assert.equal(shouldUseRcodingScheduleSkill("assistant", "你好"), false);
});

test("研发会话要求明确的 rCoding 或通知渠道语义", () => {
  assert.equal(
    shouldUseRcodingScheduleSkill(
      "development",
      "请通过我的 rCoding 定时任务每天检查项目",
    ),
    true,
  );
  assert.equal(
    shouldUseRcodingScheduleSkill(
      "development",
      "把每天的检查结果通过 iLink 推送给我",
    ),
    true,
  );
  assert.equal(
    shouldUseRcodingScheduleSkill("development", "给项目实现 cron 解析器"),
    false,
  );
});

test("自动 Skill 使用随 Gateway 分发的固定文件并明确排除官方业务", () => {
  const skill = resolveRcodingScheduleSkill(
    "assistant",
    "每周一提醒我看项目周报",
  );
  assert.equal(skill?.name, "rcoding-schedule");
  assert.match(
    skill?.path ?? "",
    /runtime-skills[\\/]rcoding-schedule[\\/]SKILL\.md$/,
  );
  assert.match(
    rcodingScheduleDeveloperInstructions("development", "用 rCoding 定时执行") ?? "",
    /不要调用 openai-docs/,
  );
  assert.equal(
    rcodingScheduleDeveloperInstructions("development", "普通代码审查"),
    undefined,
  );
});
