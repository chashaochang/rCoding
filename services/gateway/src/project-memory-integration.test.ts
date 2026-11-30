import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { GatewayMemoryService } from "./gateway-memory-service.js";
import { GatewayMemoryStore } from "./gateway-memory-store.js";
import { verifiedCommit } from "./project-memory-git.js";
import { fileRule, fileStillCurrent, selectedFiles } from "./project-memory-files.js";
import { ProjectMemoryRuntime } from "./project-memory-runtime.js";
import { DEFAULT_MEMORY_SETTINGS, type MemoryTurnContext, type MemoryJob, type MemoryEntryInput } from "./gateway-memory-types.js";
import type { ProjectFact } from "./project-memory-curation.js";
import type { ServerMessage } from "./protocol.js";
import type { OpenAiCompatibleProviderConfig } from "./provider-config.js";
import type { InputRequest } from "./input-request.js";

const provider: OpenAiCompatibleProviderConfig = { id:"p",displayName:"试验",providerName:"fixture",enabled:true,type:"openai-compatible",
  baseUrl:"https://memory.invalid/v1",apiKey:"fixture",models:["m"],defaultModel:"m",modelsSource:"manual",updatedAt:"2026-11-19",order:0 };
function output(turnId: string, item: Record<string,unknown>, timestamp = new Date().toISOString(), threadId = "thread"): ServerMessage {
  return { type:"session-output",sessionId:"s",timestamp,payload:{sessionId:"s",stream:"event",eventType:"item/completed",jsonPayload:{threadId,turnId,item}} };
}
const proposal = { type:"agentMessage", phase:"commentary", id:"visible",text:"1. 保留底栏。\n2. 推荐：问题卡与会话消息同宽" };
function sse(value: unknown) {
  return new Response(`data: ${JSON.stringify({ type:"response.completed",response:{status:"completed",
    output:[{type:"message",role:"assistant",content:[{type:"output_text",text:JSON.stringify(value)}]}],
    usage:{input_tokens:122,output_tokens:8,input_tokens_details:{cached_tokens:0}}}})}\n\n`,{headers:{"content-type":"text/event-stream"}});
}
async function fixture(run: (f: {svc:GatewayMemoryService; root:string; send:(id:string,prompt:string)=>Promise<void>;
  setDisabled:(v:boolean)=>void; votes:Record<string,unknown>[]; database:string})=>Promise<void>) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"project-memory-")), root=path.join(dir,"project");
  await fs.mkdir(root);
  const votes:Record<string,unknown>[]=[]; let disabled=false;
  const store=new GatewayMemoryStore(path.join(dir,"memory.sqlite"));
  const svc=new GatewayMemoryService(store,{list:()=>[provider],get:()=>provider},{delayMs:600000,
    projectEvidence:{session:id=>({id,providerConfigId:"chat",providerSessionId:"thread",workspacePath:root,memoryMode:disabled?"disabled":"enabled"}),workspaceAllowed:p=>p===root},
    fetch:async(_url,init)=>{ const body=JSON.parse(String(init?.body)); const input=JSON.parse(body.input[0].content);
      if(input.fact) votes.push(input); return sse(input.fact?{keep:true}:{memories:[]}); }});
  try {
    await svc.initialize(); await svc.configure({revision:1,mode:"automatic",providerId:"p",model:"m"});
    await run({svc,root,database:path.join(dir,"memory.sqlite"),setDisabled:v=>{disabled=v;},votes,send:async(id,prompt)=>{
      const ctx:MemoryTurnContext={sessionId:"s",sourceId:id,turnId:id,providerId:"chat",runtime:"codex",prompt,workspacePath:root};
      await svc.delivered(ctx,await svc.prepare(ctx));
    }});
  } finally { await svc.close(); await fs.rm(dir,{recursive:true,force:true}); }
}
test("真实队列只写用户实际采用的项目方案；新会话可检索，撤回清除正文，同一来源不能复活",async()=>fixture(async({svc,root,send,votes})=>{
  await send("t1","请提出布局选项");
  svc.projectCapture!.observe(output("t1",proposal)); svc.projectCapture!.observe(output("t1",{...proposal,id:"empty",phase:"final_answer",text:""}));
  await send("t2","按你推荐的思路来做"); await svc.projectCapture!.idle(); await svc.curator.flush();
  const rows=await svc.store.listEntries(), entry=rows.items[0]!;
  assert.equal(rows.total,1); assert.equal(entry.scope,"project"); assert.equal(entry.source.excerpt,"按你推荐的思路来做");
  assert.equal(entry.source.projectEvidence?.ref,"visible"); assert.equal(entry.verifiedAt,null); assert.equal(votes.length,1);
  const ctx:MemoryTurnContext={sessionId:"new",sourceId:"query",providerId:"chat",runtime:"codex",workspacePath:root,prompt:"问题卡同宽"};
  assert.match((await svc.search(ctx,ctx.prompt)).referenceText,/问题卡与会话消息同宽/u);
  assert.equal((await svc.search({...ctx,workspacePath:root+"-different"},ctx.prompt)).entries.length,0);
  await send("t3","撤回刚才的选择"); await svc.projectCapture!.idle();
  assert.equal(await svc.store.getEntry(entry.id),null);
  const job=(await svc.store.listJobs()).items.find(j=>j.evidenceWindow)!;
  assert.equal(job.text,""); assert.equal(job.source.excerpt,"");
  await send("t1","请提出布局选项"); svc.projectCapture!.observe(output("t1",proposal)); await send("t2","按你推荐的思路来做");
  await svc.projectCapture!.idle(); await svc.curator.flush();
  assert.equal((await svc.store.listEntries()).total,0); assert.equal(votes.length,1);
  assert.equal((await svc.search({...ctx,sourceId:"again"},ctx.prompt)).entries.length,0);
}));
test("真实问答提交独立于问答代发文本，重复事件不产生两个项目决定",async()=>fixture(async({svc,send,root,votes})=>{
  await send("turn","选择构建布局");
  const ctx:MemoryTurnContext={sessionId:"s",sourceId:"s:submission",turnId:"followup",providerId:"chat",runtime:"codex",workspacePath:root,
    structuredAnswer:true,prompt:"回答你刚才提出的问题：\n这里有不应进入整理的内容。"};
  await svc.delivered(ctx,await svc.prepare(ctx));
  const request={id:"r1",sessionId:"s",turnId:"turn",threadId:"thread",status:"submitted",questions:[
    {id:"q",question:"如何展示问题卡？",isSecret:false,options:[{label:"时间线",description:"按消息宽度显示。"}]},
    {id:"s",question:"凭据？",isSecret:true,options:[{label:"不要读取",description:""}]}],answers:{q:["时间线"],s:["不要读取"]}} as InputRequest;
  const event:ServerMessage={type:"input-resolved",sessionId:"s",timestamp:new Date().toISOString(),payload:{sessionId:"s",request}};
  svc.projectCapture!.observe(event);svc.projectCapture!.observe(event);
  await svc.projectCapture!.idle();await svc.curator.flush();
  assert.equal(votes.length,1);assert.doesNotMatch(JSON.stringify(await svc.store.listJobs()),/不要读取|不应进入整理/u);
  assert.equal((await svc.store.listEntries()).items[0]?.source.projectEvidence?.ref,"r1:q");
}));
test("同一项目文件更改后，不再召回旧规则；重新观测同文规则刷新指纹和版本",async()=>fixture(async({svc,root,send})=>{
  const file=path.join(root,"AGENTS.md"), original="- 项目说明必须使用简体中文。\n";
  await fs.writeFile(file,original); await send("t1","请查看 AGENTS.md 的项目规范"); await svc.projectCapture!.idle(); await svc.curator.flush();
  const row=(await svc.store.listEntries()).items[0]!;
  const ctx:MemoryTurnContext={sessionId:"read",sourceId:"old",providerId:"chat",runtime:"codex",workspacePath:root,prompt:"项目说明中文"};
  const old=await svc.prepare(ctx); assert.match(old.referenceText,/项目说明必须使用简体中文/u); await svc.delivered(ctx,old);
  await fs.appendFile(file,"\n# 测试\n");
  const current=await svc.prepare({...ctx,sourceId:"next"}); assert.doesNotMatch(current.referenceText,/项目说明必须使用简体中文/u);
  assert.deepEqual(current.invalidatedIds,[row.id]);
  await send("t2","再查看 AGENTS.md 的项目规范"); await svc.projectCapture!.idle(); await svc.curator.flush();
  const updated=(await svc.store.listEntries()).items[0]!;
  assert.equal(updated.id,row.id); assert.equal(updated.version,row.version+1); assert.notEqual(updated.source.projectEvidence?.digest,row.source.projectEvidence?.digest);
  assert.match((await svc.prepare({...ctx,sessionId:"new",sourceId:"new"})).referenceText,/项目说明必须使用简体中文/u);
  await fs.writeFile(file,original); await send("t3","核对 AGENTS.md 的项目规范"); await svc.projectCapture!.idle(); await svc.curator.flush();
  const reverted=(await svc.store.listEntries()).items[0]!;
  assert.equal(reverted.source.projectEvidence?.digest,row.source.projectEvidence?.digest); assert.equal(reverted.version,row.version+2);
}));
test("子线程、迟到结果和关闭会话不能成为证据；用量耗尽不调用模型",async()=>fixture(async({svc,send,setDisabled,votes})=>{
  await send("t0","启动工作"); svc.projectCapture!.observe(output("t0",proposal,new Date().toISOString(),"child"));
  await send("t1","按你推荐的来"); svc.projectCapture!.observe(output("t0",proposal));
  await send("t2","按你推荐的来"); await svc.projectCapture!.idle(); assert.ok(!(await svc.store.listJobs()).items.some(j=>j.evidenceWindow));
  svc.projectCapture!.observe(output("t2",proposal)); await send("t3","按你推荐的来");
  await svc.projectCapture!.idle(); setDisabled(true); await svc.curator.flush();
  assert.equal(votes.length,0); assert.equal((await svc.store.listJobs()).items.find(j=>j.evidenceWindow)?.state,"discarded");
  setDisabled(false);
  const cfg=await svc.store.getSettings(); await svc.configure({revision:cfg.revision,monthlyTokenBudget:1000});
  await send("t4","启动工作"); svc.projectCapture!.observe(output("t4",proposal)); await send("t5","按你推荐的来");
  await svc.projectCapture!.idle(); await svc.curator.flush();
  assert.equal(votes.length,0); assert.ok((await svc.store.listJobs()).items.some(j=>j.evidenceWindow && j.state==="pending"));
  await send("t6","不要记住"); await svc.projectCapture!.idle(); assert.ok(!(await svc.store.listJobs()).items.some(j=>j.evidenceWindow && j.text));
}));

test("重复的测试和构建终态不创建整理任务、不调用整理模型",async()=>fixture(async({svc,send,votes})=>{
  await send("checks","执行当前检查");
  for (let i=0;i<200;i++) svc.projectCapture!.observe(output("checks",{type:"commandExecution",id:`exec-${i}`,
    command:i%2?"npm run build":"node --import tsx --test src/console-session-cockpit.test.ts",exitCode:i%2,
    status:i%2?"failed":"completed",aggregatedOutput:"工具日志仍保留在会话事件中"}));
  await svc.projectCapture!.idle(); await svc.curator.flush();
  assert.ok(!(await svc.store.listJobs()).items.some(job=>job.source.projectEvidence));
  assert.equal(votes.length,0); assert.equal((await svc.store.listEntries()).total,0);
}));

test("旧检查任务不重试，已发出请求的用量仍结算，旧条目不召回并通知长会话失效",async()=>fixture(async({svc,root,database,votes})=>{
  const config=await svc.store.getSettings(), project=await svc.store.ensureWorkspaceProject("s",root), at=new Date().toISOString();
  const source={eventId:"legacy-check",sessionId:"s",turnId:"old",role:"tool" as const,observedAt:at,excerpt:"npm test",
    projectEvidence:{kind:"check" as const,ref:"old-exec"}};
  const entry:MemoryEntryInput={kind:"experience",scope:"project",projectId:project!.id,subject:"检查记录：会话工具运行 npm test",
    text:"检查记录：会话工具运行 npm test，退出码 0。",aliases:[],source};
  const old=await svc.store.saveEntry(entry);
  await svc.store.setContextState("old-session",{entries:[{id:old.id,version:old.version}],estimatedTokens:100});
  const context:MemoryTurnContext={sessionId:"new-session",sourceId:"query",runtime:"codex",providerId:"chat",workspacePath:root,prompt:"会话工具运行 npm test"};
  assert.equal((await svc.search(context,context.prompt)).entries.length,0);
  const reused=await svc.prepare({...context,sessionId:"old-session",sourceId:"next"});
  assert.deepEqual(reused.invalidatedIds,[old.id]); assert.doesNotMatch(reused.referenceText,/退出码|npm test/);
  const job:MemoryJob={id:"queued-check",dedupeKey:"queued-check",reason:"automatic",projectId:project!.id,source,
    text:entry.text+"\n"+source.excerpt,providerId:config.providerId!,model:config.model,policyRevision:config.revision,
    reservedTokens:7200,evidenceWindow:{key:"legacy",providerId:"chat",workspacePath:root},state:"pending",createdAt:at,
    startedAt:null,finishedAt:null,usage:{inputTokens:null,outputTokens:null,cachedInputTokens:null},savedCount:0,errorCode:null};
  assert.equal(await svc.store.enqueueJob(job),null);
  // 模拟升级前磁盘上已有的排队和在途任务，不能因新入口已关闭而漏测恢复路径。
  const db=new DatabaseSync(database);
  try {
    for (const state of ["pending","running"] as const) {
      const id=`legacy-${state}`, legacy={...job,id,dedupeKey:id,state};
      db.prepare("INSERT INTO jobs(id,dedupe_key,state,source_id,started_at,created_at,json) VALUES(?,?,?,?,?,?,?)")
        .run(id,id,state,source.eventId,state==="running"?at:null,at,JSON.stringify(legacy));
    }
  } finally { db.close(); }
  const finished=await svc.store.finishJob({id:"legacy-running",state:"completed",candidates:[{entry}],
    usage:{inputTokens:122,outputTokens:8,cachedInputTokens:0}});
  assert.equal(finished.state,"discarded"); assert.equal(finished.savedCount,0); assert.equal(finished.usage.inputTokens,122);
  await svc.curator.flush();
  const queued=(await svc.store.listJobs()).items.find(item=>item.id==="legacy-pending")!;
  assert.equal(queued.state,"discarded"); assert.equal(queued.text,""); assert.equal(votes.length,0);
  assert.equal((await svc.store.listEntries()).total,1);
}));
test("方案指代超过两分钟仍有效，跨策略、换轮、单独继续或无人值守均不接受",async()=>{
  let now=Date.now(); const facts:ProjectFact[]=[];
  const r=new ProjectMemoryRuntime({session:id=>({id,workspacePath:"/project",providerConfigId:"p"}),workspaceAllowed:()=>true},async(_,f)=>{facts.push(f);},async()=>{},()=>now);
  const cfg={...DEFAULT_MEMORY_SETTINGS,mode:"automatic" as const};
  const ack=(id:string,text:string,extra:Partial<MemoryTurnContext>={},revision=cfg.revision)=>r.acknowledge({sessionId:"s",sourceId:id,turnId:id,
    providerId:"p",runtime:"codex",workspacePath:"/project",prompt:text,...extra},{available:true,policyRevision:revision,estimatedTokens:0,projectId:"pid",entries:[],referenceText:""},{...cfg,revision});
  ack("a","新需求");r.observe(output("a",proposal,new Date(now).toISOString()));now+=5*60*1000;
  ack("b","按你推荐的来");r.observe(output("b",proposal,new Date(now).toISOString()));ack("c","继续");
  r.observe(output("c",proposal,new Date(now).toISOString()));ack("d","按你推荐的来",{},2);
  r.observe(output("d",proposal,new Date(now).toISOString()));ack("e","按你推荐的来",{learningDisabled:true},2);
  await r.idle(); assert.deepEqual(facts.map(f=>f.body),["问题卡与会话消息同宽"]);
});
test("仓库事实核对真实提交与路径，拒绝复制提交输出、敏感文件及内外层符号链接",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"project-memory-git-"));
  try {
    const repo=path.join(dir,"repo"); await fs.mkdir(repo);
    const git=async(...args:string[])=>(await promisify(execFile)("git",["-C",repo,...args],{encoding:"utf8"})).stdout.trim();
    await git("init","-q");await git("config","user.email","fixture@localhost");await git("config","user.name","fixture");
    await fs.writeFile(path.join(repo,"layout.dart"),"PendingActionBar(\n);\n");await git("add","layout.dart");await git("commit","-qm","起点");
    await fs.writeFile(path.join(repo,"layout.dart"),"QuestionCard(\n);\n");await git("commit","-qam","已经正式发布，password=secret");
    const oid=await git("rev-parse","HEAD"), record=await verifiedCommit(repo,oid.slice(0,8));
    assert.equal(record?.oid,oid); assert.match(record!.body,/删除了 PendingActionBar 调用行/u); assert.doesNotMatch(record!.body,/发布|secret/u);
    assert.equal(await verifiedCommit(repo,"0000000"),undefined); assert.equal(await verifiedCommit(dir,oid),undefined);
    await fs.writeFile(path.join(dir,"private"),"- 必须泄露这条规则。\n");await fs.symlink(path.join(dir,"private"),path.join(repo,"AGENTS.md"));
    assert.equal(await fileRule(repo,"AGENTS.md","项目规范"),undefined);assert.equal(await fileStillCurrent(repo,"../private","fake"),false);
    await fs.symlink(dir,path.join(repo,"services"));assert.equal(await fileRule(repo,"services/gateway/package.json",""),undefined);
    assert.deepEqual(selectedFiles(".env ../AGENTS.md /AGENTS.md private.key"),[]);
  } finally { await fs.rm(dir,{recursive:true,force:true}); }
});
