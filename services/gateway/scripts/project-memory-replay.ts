import fs from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { GatewayMemoryCurator } from "../src/gateway-memory-curator.js";
import { GatewayMemoryStore } from "../src/gateway-memory-store.js";
import { GatewayMemoryService } from "../src/gateway-memory-service.js";
import { evidenceJob } from "../src/project-memory-curation.js";
import { collectMaterials, privateText, type Batch, type Material } from "./project-memory-replay-input.js";
import type { MemoryJobInput, MemorySettings } from "../src/gateway-memory-types.js";
import type { StoredProviderConfig } from "../src/provider-config.js";

// 离线维护工具；不开放 HTTP 入口，不接受生产数据库作为输出。所有数据库从已脱离服务的试验快照复制。
const [rootArg, reviewArg, outArg, mode, originalArm] = process.argv.slice(2);
if (!rootArg || !reviewArg || !outArg || !["--prepare","--model","--from-user"].includes(mode)) throw new Error("用法：项目根 原试验目录 新输出目录 --prepare|--model|--from-user [同一试验的仅用户组目录]");
const root = await fs.realpath(rootArg), review = await fs.realpath(reviewArg), out = path.resolve(outArg);
if (!path.isAbsolute(outArg) || !(await fs.stat(out).catch(()=>null))?.isDirectory() || out === review || out.startsWith(path.join(root,"services/gateway/data")+"/")) throw new Error("输出必须为独立试验目录");
const read = async (name: string) => JSON.parse(await fs.readFile(path.join(review,name),"utf8"));
const batches: Batch[] = (await read("prepared.json")).batches, config: MemorySettings = await read("config-at-execution.json");
const sessions = (await read("sessions.json")).items;
if (batches.length!==7 || new Set(batches.map(b=>b.sessionId)).size!==7 || batches.reduce((n,b)=>n+b.turns.length,0)!==64) throw new Error("试验样本不一致");
const artifact = (p: string, v: unknown) => fs.writeFile(path.join(out,p),JSON.stringify(v,null,2)+"\n",{mode:0o600});
const materials: Material[] = [], counts = [];
for (const batch of batches) {
  const s = sessions.find((s: {id:string})=>s.id===batch.sessionId);
  if (s?.workspacePath!==root || s.scheduleId || s.scheduleRunId) throw new Error("会话范围不一致");
  const result = await collectMaterials(root,batch,s,config);
  materials.push(...result.chosen); counts.push({id:s.id.slice(0,8),...result.counts});
}
await artifact("materials.json",{counts,materials});
console.log("有界样本",JSON.stringify(counts),"入选材料",materials.length);
if (mode==="--prepare") process.exit(0);
const stored: StoredProviderConfig[] = JSON.parse(await fs.readFile(path.join(root,"services/gateway/data/providers.json"),"utf8"));
const provider = stored.find(p=>p.id===config.providerId && p.enabled && p.type==="openai-compatible");
if (!provider || !config.model || ![...provider.models,provider.defaultModel].includes(config.model)) throw new Error("原试验的整理模型不可用");
const providers = { list:()=>[provider],get:(id:string)=>id===provider.id ? provider : undefined };
const modelConfig = [config.mode,config.model,config.providerId,config.maxInputTokens,config.maxOutputTokens,config.monthlyTokenBudget];
const seed = path.join(review,"memory-before.sqlite"), seedDb = new DatabaseSync(seed,{readOnly:true});
const seedIds = new Set(seedDb.prepare("SELECT id FROM entries").all().map(x=>x.id)); seedDb.close();
let previous = seed;
const probes = ["问题卡 时间线 宽度", "移除底部快捷入口", "PendingActionBar", "input_request_interaction_test.dart", "主控调度子角色", "AGENTS.md",
  "顶栏状态面板 更新说明 系统页", "Console 三种提示音", "上报频率 设置里能关"];
if (mode === "--from-user") {
  if (!originalArm) throw new Error("缺少仅用户组快照");
  const from=await fs.realpath(originalArm), oldDb=new DatabaseSync(path.join(from,"user.sqlite"),{readOnly:true});
  try {
    const old=oldDb.prepare("SELECT json FROM jobs WHERE dedupe_key LIKE 'trial:%'").all().map(r=>JSON.parse(String(r.json)));
    const actual=new Map(old.flatMap(j=>j.captureTurns.map((t:{source:{eventId:string};text:string})=>[t.source.eventId,t.text])));
    if (actual.size!==64 || old.some(j=>j.state!=="completed" || j.model!==config.model || j.providerId!==config.providerId)
      || batches.some(b=>b.turns.some(t=>actual.get(`trial:${t.sessionId}:${t.at}`)!==privateText(t.text)))
      || oldDb.prepare("SELECT 1 FROM jobs WHERE json_extract(json,'$.evidenceWindow') IS NOT NULL LIMIT 1").get()) throw new Error("原始用户组不匹配");
  } finally {oldDb.close();}
  previous=path.join(from,"user.sqlite");
}
for (const arm of ["user","choice","project"]) {
  const db = path.join(out,`${arm}.sqlite`);
  await fs.copyFile(previous,db,fs.constants.COPYFILE_EXCL);
  const store = new GatewayMemoryStore(db);
  const grouped: MemoryJobInput[] = [], ids = new Set<string>();
  const settings = await store.getSettings();
  if (JSON.stringify(modelConfig)!==JSON.stringify([settings.mode,settings.model,settings.providerId,settings.maxInputTokens,settings.maxOutputTokens,settings.monthlyTokenBudget])) throw new Error("隔离快照模型或预算不匹配");
  if (arm==="user" && mode==="--from-user") { /* 完整保留相同原始请求的正式回包及计量，再从这个快照复跑新通道。 */ }
  else if (arm==="user") {
    for (const batch of batches) {
      let group = 0, prior = 0, count = 0;
      for (const t of batch.turns) {
        const at = Date.parse(t.at);
        if (at-prior>=120000 || count>=6) { group++; count=0; }
        prior=at; count++;
        const text=privateText(t.text),eventId=`trial:${t.sessionId}:${t.at}`;
        const source={eventId,role:"user" as const,sessionId:t.sessionId,turnId:eventId,observedAt:t.at,excerpt:text.slice(0,320)};
        grouped.push({ reason:"automatic",projectId:batch.projectId,text,source,dedupeKey:eventId,policyRevision:settings.revision,
          providerId:provider.id,model:config.model!,reservedTokens:config.maxInputTokens+config.maxOutputTokens,
          captureKey:`${t.sessionId}:${group}`,captureTurns:[{text,source}],readyAt:"2099-01-01T00:00:00.000Z" } as MemoryJobInput);
      }
    }
  } else for (const {w,fact} of materials.filter(m=>arm==="choice"?m.fact.kind==="choice":m.fact.kind!=="choice")) {
    const job=evidenceJob(w,fact,settings); if (job) grouped.push(job);
  }
  for (const input of grouped) { const job=await store.enqueueJob(input); if (!job) throw new Error("试验材料未入队"); ids.add(job.id); }
  if (arm==="user") {
    // 在私有副本里推进静默时钟；分组已按真实时间及同一会话的六轮上限计算。
    const clock=new DatabaseSync(db); clock.prepare("UPDATE jobs SET json=json_set(json,'$.readyAt','2000-01-01T00:00:00.000Z') WHERE state='pending'").run(); clock.close();
  }
  let requests=0, failedNetwork=false;
  const curator = new GatewayMemoryCurator(store,providers,{evidenceAllowed:async job=>materials.some(m=>m.w.sessionId===job.source.sessionId && m.fact.ref===job.source.projectEvidence?.ref),
    fetch:async (url,init)=>{ requests++; try { const r=await fetch(url,init); if(!r.ok) console.error("模型 HTTP 状态",r.status); return r; }
      catch (e) { failedNetwork=true; console.error("模型连接失败",(e as {cause?:{code?:string}}).cause?.code??"fetch_failed"); throw e; } }});
  console.log(arm,"新增任务",ids.size);
  try {
    for (let i=0;i<Math.ceil(ids.size/20)+1;i++) { await curator.flush(); if(failedNetwork) throw new Error("试验模型连接受限"); }
    const rows=(await store.listEntries({limit:100})).items.filter(r=>!seedIds.has(r.id));
    const sql=new DatabaseSync(db,{readOnly:true});
    const jobs=sql.prepare("SELECT id,json,dedupe_key FROM jobs").all().filter(row=>ids.has(String(row.id)) || arm==="user" && mode==="--from-user" && String(row.dedupe_key).startsWith("trial:")).map(row=>JSON.parse(String(row.json))); sql.close();
    const service=new GatewayMemoryService(store,providers,{projectEvidence:{session:()=>undefined,workspaceAllowed:cwd=>cwd===root}});
    const recall: Record<string,string[]> = {};
    for (const q of probes) {
      const hit=await service.search({sessionId:`trial-read:${q}`,providerId:provider.id,sourceId:`read:${q}`,runtime:"codex",prompt:q,workspacePath:root},q);
      recall[q]=hit.entries.map(e=>rows.find(r=>r.id===e.id)?.text??"(已有记忆)");
    }
    const result={arm,requests,reusedRequests:arm==="user" && mode==="--from-user"?jobs.length:0,incrementalJobs:jobs.length,completed:jobs.filter(j=>j.state==="completed").length,saved:jobs.reduce((n,j)=>n+j.savedCount,0),
      errors:jobs.filter(j=>j.state!=="completed").map(j=>j.errorCode),input:jobs.reduce((n,j)=>n+(j.usage.inputTokens??0),0),output:jobs.reduce((n,j)=>n+(j.usage.outputTokens??0),0),
      unknownUsage:jobs.filter(j=>j.usage.inputTokens===null||j.usage.outputTokens===null).length, entries:rows.map(r=>({kind:r.source.projectEvidence?.kind??"user",origin:r.source.sessionId?.slice(0,8),text:r.text})),recall};
    await artifact(`${arm}.json`,result);
    console.log(arm,JSON.stringify({requests,saved:result.saved,total:rows.length,input:result.input,output:result.output,errors:result.errors}));
    if(result.errors.length) throw new Error("试验任务未全部完成");
    previous=db;
  } finally { await curator.stop(); await store.close(); }
}
