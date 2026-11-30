import test from "node:test";
import assert from "node:assert/strict";
import { assistantSearchPolicy, assistantSkill } from "./assistant-search-policy.js";

test("语义策略辅助时效检索，问候/改写不强制，禁网跟进继承限制", () => {
  for (const prompt of ["分析513110 ETF昨天美股市场信息、溢价和资讯", "帮我查一下tibo的X推文", "latest news"]) {
    assert.equal(assistantSearchPolicy(prompt).requiresSearch, true);
  }
  for (const prompt of ["你好", "翻译：今天有最新新闻", "总结以下新闻：今天有新变化"]) {
    assert.equal(assistantSearchPolicy(prompt).requiresSearch, false);
    assert.equal(assistantSearchPolicy(prompt).webAllowed, true);
  }
  const follow = assistantSearchPolicy("继续", ["新闻", "不要联网，用已有资料回答", "重试"]);
  assert.equal(follow.webAllowed, false);
  assert.equal(follow.requiresSearch, false);
  assert.equal(assistantSearchPolicy("重新搜索今天的新闻", ["不要联网"]).requiresSearch, true);
  for (const prompt of ["再看看", "继续分析", "go on"]) {
    assert.equal(assistantSearchPolicy(prompt, ["昨天的新闻"]).contextPrompt, "昨天的新闻");
    assert.equal(assistantSearchPolicy(prompt, ["昨天的新闻"]).requiresSearch, true);
  }
});

test("Skill目录只读取内建研究技能，不能读取本机路径", () => {
  assert.match(assistantSkill("web-research").instructions, /web_search/);
  for (const name of ["/etc/passwd", "../../SKILL.md", "shell"]) assert.throws(() => assistantSkill(name));
});
