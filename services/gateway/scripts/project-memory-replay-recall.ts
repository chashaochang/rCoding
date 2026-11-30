import fs from "node:fs/promises";
import path from "node:path";
import { GatewayMemoryService } from "../src/gateway-memory-service.js";
import { GatewayMemoryStore } from "../src/gateway-memory-store.js";
const [root, out] = process.argv.slice(2);
if (!root || !out || !path.isAbsolute(root) || !path.isAbsolute(out)) throw Error("用法：试验项目绝对路径 三组隔离结果目录");
const probes: [string,string[]][] = [
  ["问题卡 时间线 宽度",["问题卡保留在时间线原位置","同一宽度"]],
  ["移除底部快捷入口",["移除底部快捷入口，只在会话时间线里的问题卡上操作"]],
  ["PendingActionBar",["da39e27c","删除了 PendingActionBar 调用行"]],
  ["input_request_interaction_test.dart",["input_request_interaction_test.dart","退出码 0"]],
  ["主控调度子角色",["不干预子角色","主控调度"]],
  ["AGENTS.md",["UI 文案只呈现用户需要理解和操作的产品信息"]],
  ["顶栏状态面板 更新说明 系统页",["不再悬停弹出","常驻一行"]],
  ["Console 三种提示音",["三种提示音","ESP32 看板"]],
  ["上报频率 设置里能关",["一天最多一次","设置里能关"]],
];
const reports = [];
for (const arm of ["user","choice","project"]) {
  const receipt=JSON.parse(await fs.readFile(path.join(out,`${arm}.json`),"utf8"));
  if(receipt.arm!==arm || receipt.errors.length) throw Error("缺少已完成的模型对照");
  const store=new GatewayMemoryStore(path.join(out,`${arm}.sqlite`));
  const svc=new GatewayMemoryService(store,{list:()=>[],get:()=>undefined},{projectEvidence:{session:()=>undefined,workspaceAllowed:cwd=>cwd===root}});
  try {
    const cases=[];
    for(const [query,required] of probes) {
      const ctx={sessionId:`unseen:${query}`,sourceId:"automatic",runtime:"codex" as const,providerId:"read-only",workspacePath:root,prompt:query};
      const auto=await svc.prepare(ctx), search=await svc.search({...ctx,sessionId:ctx.sessionId+":search",sourceId:"search"},query);
      const hit=(s:string)=>required.every(word=>s.includes(word));
      cases.push({query,automatic:hit(auto.referenceText),search:hit(search.referenceText),automaticTokens:auto.estimatedTokens,
        automaticExcerpt:auto.referenceText,searchExcerpt:search.referenceText});
    }
    const summary={arm,automatic:cases.filter(c=>c.automatic).length,search:cases.filter(c=>c.search).length,total:cases.length};
    reports.push({...summary,cases});console.log(summary);
  } finally {await svc.close();}
}
await fs.writeFile(path.join(out,"recall.json"),JSON.stringify(reports,null,2)+"\n",{mode:0o600});
