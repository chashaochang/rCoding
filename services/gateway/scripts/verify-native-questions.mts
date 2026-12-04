import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import { CodexAppServerClient } from "../src/codex-app-server-client.js";
import { loadGatewayConfig } from "../src/config.js";
import { InputRequestStore } from "../src/input-request-store.js";
import { SessionInputService } from "../src/session-input-service.js";

// 显式运行才调用模型；参数指定已配置 Provider 的文件，密钥只从其 env_key 读取。
// 独立临时 CODEX_HOME、随机端口、只读沙箱和临时工作目录，结束后清理。
const sourcePath = process.argv[2];
const resultPath = process.argv[3] ? path.resolve(process.argv[3]) : undefined;
if (!sourcePath || !resultPath) throw new Error("usage: node --import tsx scripts/verify-native-questions.mts <provider-config> <result.json>");
const source = fs.readFileSync(sourcePath, "utf8");
const model = /^model\s*=\s*"([^"]+)"/m.exec(source)![1];
const provider = /^model_provider\s*=\s*"([^"]+)"/m.exec(source)![1];
const block = source.split(`[model_providers.${provider}]`)[1].split(/\n\[/)[0];
const key = /^env_key\s*=\s*"([^"]+)"/m.exec(block)![1];
assert.ok(process.env[key], "native smoke requires current provider credential");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "rcoding-native-question-"));
fs.chmodSync(root, 0o700);
const nativeHome = path.join(root, "native"); fs.mkdirSync(nativeHome);
fs.writeFileSync(path.join(nativeHome,"config.toml"), `model = "${model}"\nmodel_provider = "${provider}"\nmodel_reasoning_effort = "low"\n[features]\nmemories = false\n[model_providers.${provider}]${block}`, {mode:0o600});
const portServer=net.createServer(); await new Promise<void>(r=>portServer.listen(0,"127.0.0.1",r));
const port=(portServer.address() as net.AddressInfo).port; await new Promise<void>(r=>portServer.close(()=>r()));
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k])=>! /^(RCODING_|GATEWAY_|CODEX_|CLAUDE_|OPENAI_|ANTHROPIC_|PI_AGENT_|DEEPSEEK_|NPM_TOKEN)/.test(k)));
const config={...loadGatewayConfig({}),codexAppServerPort:port,codexAppServerRequestTimeoutMs:45000};
const client = new CodexAppServerClient(config, {CODEX_HOME:nativeHome,[key]:process.env[key]!}, {isolated:true,environment:cleanEnv,stopTimeoutMs:3000});
const store=new InputRequestStore();
let session:any, answerError:unknown, autoAnswer=true;
const seen:any[]=[]; const submissions:Promise<unknown>[]=[]; const results:any[]=[];
const service = new SessionInputService(store, {
 getSession:()=>session,
 respond:(id,result)=>client.respond(id,result),
 sendAnswer:async (_id,prompt,followUp,submissionId)=>followUp
   ? client.request("turn/start",{threadId:session.threadId,input:[{type:"text",text:prompt}],clientUserMessageId:submissionId,model,effort:"low"})
   : client.steerTurn(session.threadId,session.activeTurnId,prompt,[],submissionId),
 onChanged:()=>{},onRpcCompleted:()=>{},
});
function send(request:any,followUp=false){
 const answers=Object.fromEntries(request.questions.map((q:any)=>[q.id,[q.options[0]?.label||"电脑"]]));
 const promise=service.submit(session.id,request.id,answers,{submissionId:"smoke-"+request.id,continueAfterTurn:followUp}).catch(e=>{answerError=e});
 submissions.push(promise);
}
client.onServerRequest(message=>{
 if(message.method==="item/tool/requestUserInput"){
  const request=service.receiveRpc(session.id,message.id,message.params||{}); if(request)send(request);
 } else { void client.respond(message.id,{decision:"decline"}); }
});
client.onNotification(message=>{
 const params:any=message.params||{};
 if(params.threadId!==session?.threadId)return;
 if(message.method==="turn/started"){session.activeTurnId=params.turn.id;session.status="running";}
 if(message.method==="serverRequest/resolved")service.resolveNative(session.id,params.requestId);
 if(["item/started","item/completed"].includes(message.method)){
  service.observeUserMessage(session.id,params);
  if(params.item?.type==="userMessage")seen.push({kind:"user",clientId:params.item.clientId});
  if(params.item?.type==="agentMessage" && message.method==="item/completed")seen.push({kind:"assistant",text:params.item.text,delivery:params.item.delivery});
  const prior=store.listBySession(session.id).length;
  const question=service.receiveAsync(session.id,params);
  if(question&&store.listBySession(session.id).length>prior&&autoAnswer)send(question);
 }
 if(message.method==="turn/completed"){session.status="completed";session.activeTurnId=undefined;service.closeInactive(session.id);}
});
async function waitFor(predicate:()=>boolean, label:string){
 const end=Date.now()+70000;
 while(Date.now()<end){if(answerError)throw answerError;if(predicate())return;await delay(100);}
 throw new Error("timeout:"+label);
}
try {
 process.chdir(root);
 await client.start();
 for (const mode of ["async-live","async-after-turn","rpc"]){
  seen.length=0; answerError=undefined; autoAnswer=mode!=="async-after-turn";
  const response:any=await client.request("thread/start", {model,cwd:root,sandbox:"read-only",approvalPolicy:"never",ephemeral:true,
    baseInstructions:"You are testing a question UI in an isolated conversation. Do not read or modify files. Do not run commands. Do not use any tools except the user question tool. Never delegate. Keep all text short.",
    config:{"features.memories":false}});
  session={id:mode,threadId:response.thread.id,status:"running"};
  const prompt=mode==="rpc"
    ? "Use request_user_input to ask exactly one question: Which test platform? Options Desktop and Mobile. After receiving the answer, reply exactly RPC_ANSWER_RECEIVED. Do not do any other work."
    : "Use request_user_input_async now to ask exactly one question: Which test platform? Options Desktop and Mobile. Do not use request_user_input. After the tool returns, write a short sentence. If I answer, reply ASYNC_ANSWER_RECEIVED. Do not do any other work.";
  await client.request("turn/start",{threadId:session.threadId,model,effort:"low",input:[{type:"text",text:prompt}],
    ...(mode==="rpc"?{collaborationMode:{mode:"plan",settings:{model,reasoning_effort:"low",developer_instructions:null}}}:{})});
  await waitFor(()=>session.status==="completed",mode);
  await Promise.all(submissions);
  const requests=store.listBySession(mode);
  assert.ok(requests.length>0,"no structured question:"+mode);
  const question=requests[0];
  if(mode==="async-after-turn"){
   assert.equal(question.status,"expired");
   send(question,true);
   await Promise.all(submissions);
   await waitFor(()=>seen.some(e=>e.text?.includes("ASYNC_ANSWER_RECEIVED")),"follow-up acknowledgement");
  }
  const last=store.getById(question.id)!;
  assert.equal(last.status,"submitted");
  const expected=mode==="rpc"?"RPC_ANSWER_RECEIVED":"ASYNC_ANSWER_RECEIVED";
  assert.ok(seen.some(e=>e.text?.includes(expected)),"model did not acknowledge:"+mode);
  results.push({mode,transport:question.transport,questions:question.questions.length,status:last.status,
    nativeClientIdConfirmed:seen.some(e=>e.clientId==="smoke-"+question.id),modelAcknowledged:true});
  console.log(JSON.stringify(results.at(-1)));
 }
} catch(error){
 results.push({error:error instanceof Error?error.message:"native verification failed"});
 process.exitCode=1;
} finally {
 await client.stop();
 fs.writeFileSync(resultPath,JSON.stringify({model,results},null,2));
 fs.rmSync(root,{recursive:true,force:true});
 console.log("native evidence saved");
}
