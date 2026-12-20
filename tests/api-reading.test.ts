import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { backend_profile, select_api_model, type ApiProfile } from "../src/backend-profile";
import { direct_api } from "../src/direct-api";
import { position_snapshot } from "../src/reading-position";
import { source_tool } from "../src/runtime/api-reading";
import { PdfLookup } from "../src/pdf/lookup";
import { backend_capabilities } from "../src/backend-capabilities";
import type { BackendInput } from "../src/backend";

const Key="api-test-only-credential";
const JPEG="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
const input:BackendInput={Session:"mock",Messages:[{Role:"system",Text:"只读"},{Role:"user",Text:"解释这一页。"}]};
const profile=(Extra:object={})=>backend_profile({Kind:"api",Provider:"openai",Model:"mock",Vision:true,
	Stream:"buffered",HistoryTools:false,SourceTools:true,...Extra}) as ApiProfile;
const respond=(args:object,name="obsidian_pdf_read")=>({status:"completed",id:"fixture",output:[
	{type:"function_call",call_id:"readid",name,arguments:JSON.stringify(args)}]});
const final={id:"a",status:"completed",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:"已读"}]}]};

function fixture(Vision=true){
	const Calls:number[]=[],Delivered:number[]=[];
	let Stale=false;
	const Reader=new PdfLookup({Path:"习题.pdf",Page:18},async path=>{
		assert.equal(path,"习题.pdf");
		return {Version:"a".repeat(64),Pages:100,check(){if(Stale)throw Error("来源已变化");},
			async text(n){Calls.push(n);return "第"+n+"页";},
			async image(n){Calls.push(n);return JPEG;}};
	});
	const Tool=source_tool({
		App:{} as any,User:{Id:"u",Role:"user",Text:"问题",Context:position_snapshot("习题.pdf","阅读",{Page:18})},
		Vision,Check(){},CheckPdf:()=>Reader.check_current(),
		Pdf:args=>Reader.run(args,Vision,()=>true),Mark:r=>Delivered.push(r.Entry.Page!)
	})!;
	return {Tool,Calls,Delivered,stale(){Stale=true;}};
}
test("Responses source tools return mixed content in-call; a second request cannot race a stale book",async()=>{
	const F=fixture(),bodies:any[]=[];
	const Run=direct_api(profile(),Key,async r=>{
		bodies.push(JSON.parse(r.body!));
		return {status:200,json:bodies.length===1?respond({action:"images",pages:[45,6,17]}):final};
	});
	const T=await Run({...input,SourceRead:F.Tool},new AbortController().signal);
	assert.equal(T.Status,"completed");assert.equal(T.Text,"已读");
	assert.deepEqual(bodies[0].tools.map((t:any)=>t.name),["obsidian_pdf_read"]);
	assert.doesNotMatch(JSON.stringify(bodies[0]),/data:image/);
	assert.equal(bodies.length,2);
	const out=bodies[1].input.at(-1);
	assert.equal(out.type,"function_call_output");assert.equal(out.call_id,"readid");
	assert.deepEqual(out.output.map((p:any)=>p.type),["input_text","input_image","input_image","input_image"]);
	assert.equal(out.output[1].image_url,JPEG);
	assert.deepEqual(F.Delivered,[45,6,17]);assert.deepEqual(F.Calls,F.Delivered);
	assert.doesNotMatch(JSON.stringify(T),/data:image|api-test-only/);
	const G=fixture();let posted=0;
	const changed=direct_api(profile(),Key,async()=>{posted++;return {status:200,json:respond({action:"read"})};});
	const T2=await changed({...input,SourceRead:{...G.Tool,Read:async args=>{const items=await G.Tool.Read(args);G.stale();return items;}}},new AbortController().signal);
	assert.equal(T2.Status,"partial");assert.equal(posted,1);assert.deepEqual(G.Delivered,[]);
});

test("only explicit tool consent: opt-out, model switch, malformed arrays, unknown calls, arbitrary paths and non-vision are contained",async()=>{
	assert.equal(backend_capabilities(profile({SourceTools:false}),{SourceRead:true}).SourceRead,false);
	assert.equal(select_api_model(profile(),"another").Profile.SourceTools,undefined);
	for(const [Consent,Vision,name,args] of [
		[false,true,"obsidian_pdf_read",{action:"image"}],
		[false,true,"obsidian_pdf_read",{action:"track",direction:"previous"}],
		[true,false,"obsidian_pdf_read",{action:"image"}],
		[true,true,"obsidian_pdf_read",{action:"images",pages:[1,1]}],
		[true,true,"obsidian_pdf_read",{action:"images",pages:[1,2,3,4,5]}],
		[true,true,"obsidian_pdf_read",{action:"read",path:"other.pdf"}],
		[true,true,"obsidian_cli_read",{action:"eval"}]
	] as const){
		const F=fixture(Vision);let attempts=0,tool:any;
		const T=await direct_api(profile({SourceTools:Consent,Vision}),Key,async r=>{
			attempts++;tool=JSON.parse(r.body!).tools;return {status:200,json:respond(args,name)};
		})({...input,SourceRead:F.Tool},new AbortController().signal);
		assert.equal(attempts,1);assert.equal(T.Status,"partial");assert.equal(!!tool,Consent);
		assert.equal(F.Calls.length+F.Delivered.length,0);
	}
});

test("the streaming Chat protocol delivers file text after a split call and does not replay secrets or expose a write tool",async()=>{
	const F=fixture(false),posts:any[]=[];
	const Fetch:typeof fetch=async(_,init)=>{
		const body=JSON.parse(String(init?.body));posts.push(body);
		const frames=posts.length===1?[
			{index:0,delta:{content:"正在核对。",tool_calls:[{index:0,id:"a",function:{name:"obsidian_pdf_read",arguments:'{"action":'}}]},finish_reason:null},
			{index:0,delta:{tool_calls:[{index:0,function:{arguments:'"read"}'}}]},finish_reason:"tool_calls"}
		]:[{index:0,delta:{content:"完成"},finish_reason:"stop"}];
		return new Response(frames.map(part=>"data: "+JSON.stringify({choices:[part]})+"\n\n").join("")+"data: [DONE]\n\n",
			{status:200,headers:{"Content-Type":"text/event-stream"}});
	};
	const T=await direct_api(profile({Stream:"auto",Provider:"opencode",Vision:false}),Key,async()=>{throw Error("no retry");},undefined,{Fetch})(
		{...input,SourceRead:F.Tool},new AbortController().signal);
	assert.equal(T.Text,"正在核对。完成");assert.equal(T.Status,"completed");assert.equal(posts.length,2);
	assert.doesNotMatch(JSON.stringify(posts[0].tools),/"image"|"focus"|obsidian_cli_read/);
	assert.equal(posts[1].messages.at(-1).role,"tool");assert.match(posts[1].messages.at(-1).content,/第18页/);
	assert.deepEqual(F.Delivered,[18]);
});

test("cancellation before the continuation does not commit a read receipt or send a page",async()=>{
	const F=fixture(),Abort=new AbortController();let Requests=0;
	const Driver=direct_api(profile(),Key,async()=>{Requests++;return {status:200,json:respond({action:"image"})};});
	const R=await Driver({...input,SourceRead:{...F.Tool,Read:async args=>{const v=await F.Tool.Read(args);Abort.abort();return v;}}},Abort.signal);
	assert.notEqual(R.Status,"completed");assert.equal(Requests,1);assert.deepEqual(F.Delivered,[]);
});
