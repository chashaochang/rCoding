import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveRcodexScheduleSkill,
  rcodexScheduleDeveloperInstructions,
  shouldUseRcodexScheduleSkill,
} from "./schedule-skill-policy.js";

test("日常助手只在明确管理计划或提醒时使用内建 Skill", () => {
  assert.equal(
    shouldUseRcodexScheduleSkill("assistant", "每天早上九点给我发 AI 新闻"),
    true,
  );
  assert.equal(
    shouldUseRcodexScheduleSkill("assistant", "帮我查看已有的定时任务"),
    true,
  );
  assert.equal(shouldUseRcodexScheduleSkill("assistant", "什么是 cron"), false);
  assert.equal(shouldUseRcodexScheduleSkill("assistant", "你好"), false);
});

test("研发会话要求明确的 rCodex 或通知渠道语义", () => {
  assert.equal(
    shouldUseRcodexScheduleSkill(
      "development",
      "请通过我的 rCodex 定时任务每天检查项目",
    ),
    true,
  );
  assert.equal(
    shouldUseRcodexScheduleSkill(
      "development",
      "把每天的检查结果通过 iLink 推送给我",
    ),
    true,
  );
  assert.equal(
    shouldUseRcodexScheduleSkill("development", "给项目实现 cron 解析器"),
    false,
  );
});

test("自动 Skill 使用随 Gateway 分发的固定文件并明确排除官方业务", () => {
  const skill = resolveRcodexScheduleSkill(
    "assistant",
    "每周一提醒我看项目周报",
  );
  assert.equal(skill?.name, "rcodex-schedule");
  assert.match(
    skill?.path ?? "",
    /runtime-skills[\\/]rcodex-schedule[\\/]SKILL\.md$/,
  );
  assert.match(
    rcodexScheduleDeveloperInstructions("development", "用 rCodex 定时执行") ?? "",
    /不要调用 openai-docs/,
  );
  assert.equal(
    rcodexScheduleDeveloperInstructions("development", "普通代码审查"),
    undefined,
  );
});
