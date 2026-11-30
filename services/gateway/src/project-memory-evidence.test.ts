import assert from "node:assert/strict";
import test from "node:test";
import { readProposal, resolveChoice, submittedChoices } from "./project-memory-choice.js";
import { commandObservation } from "./project-memory-command.js";
import type { InputRequest } from "./input-request.js";
import { evidenceCandidates, evidenceInput, evidenceJob } from "./project-memory-curation.js";
import { DEFAULT_MEMORY_SETTINGS, type MemoryJob } from "./gateway-memory-types.js";

test("选 B 不等于接受推荐 A，下一次的推荐指向新展示的第二种布局", () => {
  const first = readProposal("- **A（推荐）**：保留底部快捷入口。\n- **B**：移除底部快捷入口，只在会话时间线里的问题卡上操作。");
  assert.equal(resolveChoice(first, "B：移除底部快捷入口，只在会话时间线里的问题卡上操作。"), "移除底部快捷入口，只在会话时间线里的问题卡上操作。");
  const next = readProposal("1. **只移除底部栏**\n2. **推荐：问题卡保留在时间线原位置，并使用会话消息同一宽度约束**\n3. **把问题卡嵌入上一条消息**\n\n我建议采用第 2 种。");
  assert.equal(resolveChoice(next, "按你推荐的来，继续"), "问题卡保留在时间线原位置，并使用会话消息同一宽度约束");
  for (const answer of ["继续", "按你推荐的来？", "这次先按你推荐的来", "不用，你继续", "别记这个", "B：另外一种内容", "选2或者3"]) {
    assert.equal(resolveChoice(next, answer), undefined, answer);
  }
  assert.equal(resolveChoice(readProposal("1. 推荐：方案甲\n2. 推荐：方案乙"), "按推荐的来"), undefined);
  assert.equal(resolveChoice(readProposal("我建议：已经部署上线。"), "按推荐的来"), undefined);
});

test("结构化问答只读取本题实际提交的公开选项", () => {
  const q = { id: "layout", header: "布局", question: "问题卡在哪里展示？", isOther: false, isSecret: false,
    options: [{ label: "时间线内", description: "跟随提问位置。" }, { label: "底部", description: "固定展示。" }] };
  const request = { id: "r1", sessionId: "s", turnId: "t", status: "submitted", questions: [q],
    answers: { layout: ["时间线内"] } } as unknown as InputRequest;
  assert.deepEqual(submittedChoices(request).map(c => c.selected), ["问题卡在哪里展示？ → 时间线内：跟随提问位置。"]);
  assert.equal(submittedChoices({ ...request,questions:[{...q,multiSelect:true}],answers:{layout:["时间线内","底部"]} })[0]?.answer,"时间线内、底部");
  for (const other of [{ status: "pending" }, { skippedQuestionIds: ["layout"] }, { questions: [{ ...q, isSecret: true }] },
    { answers: { layout: ["未展示"] } }, { answers: { layout: ["时间线内", "底部"] } }]) {
    assert.equal(submittedChoices({ ...request, ...other } as InputRequest).length, 0);
  }
});

test("同一方案的编号步骤不能当作互斥选项；只有明确回指的确认才绑定方案",()=>{
  const plan="我建议这样调整：\n\n1. **顶栏**：点按钮展开说明，不再悬停。\n2. **系统页**：常驻 Gateway 版本。\n\n另一种做法是保留悬浮说明。我推荐上面的行内展开方式。按这个布局改可以吗？";
  assert.equal(resolveChoice(readProposal(plan),"可以，按你的来。"),"顶栏：点按钮展开说明，不再悬停。 系统页：常驻 Gateway 版本。");
  assert.equal(resolveChoice(readProposal(plan),"选2"),undefined);
  const sound="建议把 Console 的三种提示音换成看板短音。现在完成音较长。\n\n按这三种一起换，并保留铃铛开关，可以吗？";
  assert.equal(resolveChoice(readProposal(sound),"可以。"),"把 Console 的三种提示音换成看板短音。");
  assert.equal(resolveChoice(readProposal(sound.replace("按这三种一起换，并保留铃铛开关，可以吗？","你觉得呢？")),"可以。"),undefined);
  const policy="设计有三个部分。\n\n上报频率和开关照上一版不变：一天最多一次，设置里能关。\n\n这版定了的话，我就把设计写进文档，然后按下面的顺序开工：\n1. 接口\n2. 页面";
  assert.equal(resolveChoice(readProposal(policy),"可以，就这么弄吧。"),"上报频率和开关照上一版不变：一天最多一次，设置里能关。");
  assert.equal(resolveChoice(readProposal(policy),"继续"),undefined);
});

test("模型无权补写个人偏好、来源或已发布状态，超预算不拆开证据",()=>{
  const cfg={...DEFAULT_MEMORY_SETTINGS,mode:"automatic" as const,providerId:"curator",model:"m"};
  const source={kind:"choice" as const,id:"ack",at:"2026-11-10T09:00:00Z",ref:"assistant-option",body:"问题卡与消息同宽",excerpt:"按你推荐的来"};
  const w={sessionId:"s",turnId:"t",sourceId:"u",projectId:"p",providerId:"chat",workspacePath:"/project",revision:cfg.revision};
  const job=evidenceJob(w,source,cfg) as MemoryJob;
  assert.equal(evidenceInput(job,50).fits,false);assert.equal(evidenceInput(job,6000).fits,true);
  assert.equal(evidenceCandidates('{"keep":false}',job).length,0);assert.equal(evidenceCandidates('{"keep":true}',job)[0]?.entry.scope,"project");
  for (const value of [{keep:true,text:"已发布"},{keep:true,scope:"personal"},{keep:true,verifiedAt:source.at},{keep:1}]) {
    assert.throws(()=>evidenceCandidates(JSON.stringify(value),job),/memory_invalid_output/u);
  }
});

test("工具检查无论成功失败都不成为记忆材料，提交仍须核实对象", () => {
  const item = { type: "commandExecution", id: "c", command: "/bin/bash -lc 'flutter test test/layout_test.dart'",
    exitCode: 0, aggregatedOutput: "已经部署，password=hunter2" };
  for (const command of [item.command, "flutter analyze", "npm test", "npm run build", "cargo test", "go test ./...",
    "node --import tsx --test src/console-session-cockpit.test.ts"]) {
    for (const exitCode of [0, 1]) assert.equal(commandObservation({ ...item, command, exitCode }), undefined, command);
  }
  for (const command of ["flutter test || true", "echo 'flutter test'", "flutter analyze; echo ok", "git push", "npm run build $(echo no)"]) {
    assert.equal(commandObservation({ ...item, command }), undefined, command);
  }
  assert.equal(commandObservation({ ...item, exitCode: null }), undefined);
  assert.deepEqual(commandObservation({ ...item, command: 'git add a.ts && git commit -m "布局"', aggregatedOutput: "[main a1b2c3d] 布局\n ..." }),
    { kind: "commit", oid: "a1b2c3d" });
});

test("旧版检查证据即使模型投保留票也不能生成新任务或候选", () => {
  const cfg={...DEFAULT_MEMORY_SETTINGS,mode:"automatic" as const,providerId:"curator",model:"m"};
  const window={sessionId:"s",turnId:"t",sourceId:"u",projectId:"p",providerId:"chat",workspacePath:"/project",revision:cfg.revision};
  const fact={kind:"check" as const,id:"exec",at:"2026-11-20T09:00:00Z",ref:"exec",body:"会话工具运行 npm test，退出码 0。",excerpt:"npm test"};
  assert.equal(evidenceJob(window,fact,cfg),undefined);
  const job={reason:"automatic",projectId:"p",text:fact.body+"\n"+fact.excerpt,
    source:{eventId:"old-check",role:"tool",observedAt:fact.at,excerpt:fact.excerpt,projectEvidence:{kind:"check",ref:"exec"}},
    evidenceWindow:{key:"legacy",providerId:"chat",workspacePath:"/project"}} as MemoryJob;
  assert.deepEqual(evidenceCandidates('{"keep":true}',job),[]);
});
