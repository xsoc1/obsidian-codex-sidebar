import { test } from "node:test";
import assert from "node:assert/strict";
import { RunLifecycle, PreparationCancelled } from "../src/runtime/lifecycle";
import { connection_models, connection_state, start_connection, type ConnectionFacts } from "../src/runtime/connection";
import { submit_turn } from "../src/runtime/submission";
import { create_send_operation } from "../src/sync/operations";
import { client_sync } from "../src/sync/types";
import { pdf_reference } from "../src/pdf/types";

test("do not publish a stale account, archive results or a mixture of two model generations",async()=>{
	let Current=true;
	const Events:string[]=[];
	const Rpc={request:async(Method:string)=>{
		Events.push(Method);
		if(Method==="account/read") { Current=false;return {account:{type:"chatgpt"}}; }
		return {};
	},send(){},close(){}};
	const Legacy=[{Id:"1",Title:"",Messages:[],LegacyThreadId:"old",ThreadId:null}];
	const Options={Version:"test",Cwd:"/fixture",Legacy,Current:()=>Current,ArchiveWarning(){assert.fail();}};
	await assert.rejects(start_connection(Rpc,Options),PreparationCancelled);
	assert.deepEqual(Events,["initialize","account/read"]);
	assert.equal(Legacy[0].LegacyThreadId,"old");
	Current=true;let Pages=0;
	await assert.rejects(connection_models({...Rpc,request:async()=>{
		if(++Pages===2) { Current=false; }
		return {data:[{id:"model-"+Pages}],nextCursor:Pages===1?"more":null};
	}},Options.Current),PreparationCancelled);
	assert.equal(Pages,2);
	Current=true;
	await assert.rejects(start_connection({...Rpc,request:async()=>({})},Options),/尚未登录/);
});

test("configured API capability, tool health, connection and in-flight retry are independent",()=>{
	const F:ConnectionFacts={Stage:"idle",Setup:false,Snapshot:false,Connected:true,Connecting:false,
		ToolWarning:false,MissingSkill:false,SkillReady:true,CatalogError:false,HasModels:true,Retrying:false,Submitting:false};
	const read=(Change:Partial<ConnectionFacts>)=>connection_state({...F,...Change});
	assert.equal(read({}).Label,"已连接");
	assert.equal(read({Snapshot:true}).Label,"已配置");
	assert.equal(read({Snapshot:true,Setup:true}).Label,"待配置");
	assert.equal(read({Connected:false}).Label,"未连接");
	assert.equal(read({MissingSkill:true}).Label,"缺少技能");
	assert.equal(read({CatalogError:true}).Label,"目录待查");
	assert.equal(read({ToolWarning:true}).Label,"工具缺失");
	assert.equal(read({Stage:"connecting"}).Label,"连接中");
	assert.equal(read({Stage:"submission-unknown"}).Request,"提交待核对");
	assert.equal(read({Stage:"submission-unknown",Submitting:true}).Request,"等待接收凭证");
	const retry=read({Stage:"generating",Retrying:true});
	assert.equal(retry.Label,"已连接");assert.equal(retry.Request,"模型服务重试中");
});

async function handoff()
{
	const Runtime=new RunLifecycle(), Ticket=Runtime.begin("origin","session"), Sync=client_sync("origin");
	const Operation=await create_send_operation(Ticket.Scope,Ticket.SessionId,"question",{Text:"?"});
	Sync.Operations.push(Operation);Ticket.OperationId=Operation.Id;
	const Calls:string[]=[];
	const Params={threadId:"origin-thread",input:[{type:"text",text:"?"},{type:"skill",name:"math-writing"},{type:"image",url:"data:image/jpeg;base64,fixture"}]};
	const Images=[{Id:"a".repeat(64)}] as any[];
	const H:Parameters<typeof submit_turn>[0]={Runtime,Ticket,Operation,Images,Params,Current:()=>Sync,
		CheckPackage:()=>{Calls.push("check");},
		Save:async()=>{Calls.push("barrier");assert.equal(Ticket.Submitted,undefined);assert.ok(Operation.Attempted);},
		Waiting:()=>{Calls.push("pending");assert.equal(Ticket.Submitted,true);},
		Connection:{request:async(Method,Data)=>{Calls.push(Method);assert.equal(Data,Params);return {turn:{id:"receipt"}};},send(){},close(){}},
		Receipt:async R=>{Calls.push("receipt");return R;}};
	return {H,Calls};
}

test("a failed before-send barrier can be resumed, but a handed-off question cannot be submitted twice",async()=>{
	const {H,Calls}=await handoff();
	await assert.rejects(submit_turn({...H,Save:async()=>{throw Error("disk full");}}),/disk full/);
	assert.deepEqual(Calls,["check"]);assert.equal(H.Operation.Attempted,false);assert.equal(H.Operation.Status,"local");
	const R=await submit_turn(H);assert.equal(R.turn.id,"receipt");
	assert.equal((H.Operation.Request as any).input[2].url,pdf_reference(H.Images[0].Id));
	assert.doesNotMatch(JSON.stringify(H.Operation),/data:image/);
	assert.deepEqual(Calls,["check","check","barrier","pending","turn/start","receipt"]);
	await assert.rejects(submit_turn(H),/未重复发送/);
	assert.equal(Calls.filter(c=>c==="turn/start").length,1);
});

test("loss of a receipt is not a failed preflight and never results in a silent retry",async()=>{
	const {H,Calls}=await handoff();
	H.Connection.request=async()=>{Calls.push("post");throw Error("no receipt");};
	await assert.rejects(submit_turn(H),/no receipt/);
	assert.equal(H.Ticket.Submitted,true);assert.equal(H.Operation.Attempted,true);
	assert.equal(H.Operation.Status,"submission-unknown");
	await assert.rejects(submit_turn(H),/未重复发送/);
	assert.equal(Calls.filter(c=>c==="post").length,1);
});

test("stale connection or cancellation before transport cannot post",async()=>{
	const {H,Calls}=await handoff();
	await assert.rejects(submit_turn({...H,CheckPackage:()=>{throw Error("package changed");}}),/package changed/);
	await assert.rejects(submit_turn({...H,Save:async()=>{H.Runtime.cancel_preparation();}}),PreparationCancelled);
	assert.deepEqual(Calls,["check"]);
	assert.equal(H.Operation.Attempted,false);
});

test("an independently recovered receipt during the disk barrier wins over a pending post",async()=>{
	const {H,Calls}=await handoff();
	await assert.rejects(submit_turn({...H,Save:async()=>{H.Operation.TurnId="previous";H.Operation.Status="completed";}}),/已变化/);
	assert.deepEqual(Calls,["check"]);assert.equal(H.Operation.Status,"completed");
});
