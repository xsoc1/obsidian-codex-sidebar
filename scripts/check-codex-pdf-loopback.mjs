// Optional offline protocol test. The real CLI uses an isolated home, a
// synthetic skill, and a scripted Responses server listening ONLY on loopback.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { zstdDecompressSync } from "node:zlib";
import { buildSync } from "esbuild";

const cli=process.argv[2];
if(!cli || !isAbsolute(cli)) { throw Error("Pass an absolute path to a local Codex executable"); }
const root=mkdtempSync(join(tmpdir(),"sidebar-protocol-"));
const bundle=join(root,"fixture.cjs"), model="gpt-6.3-astra";
const version=JSON.parse(readFileSync("manifest.json","utf8")).version;
const jpeg="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
const modules=["pdf/lookup","history-reader","rpc","reading-position","obsidian-tool","skills"];
buildSync({stdin:{contents:modules.map(n=>'export * from "./src/'+n+'"').join(";"),resolveDir:process.cwd()},bundle:true,platform:"node",outfile:bundle});
const {PdfLookup,PdfReadPolicy,ForwardPdfImage,PdfReadTool,JsonRpcPeer,ObsidianTool,
	history_read_tool,position_snapshot,position_prompt,pdf_focus,skill_input}=createRequire(import.meta.url)(bundle);
const note=position_snapshot("Demo.pdf","阅读",{Page:74,View:{Left:0,Top:.55,Right:1,Bottom:1,Rotation:0,Point:{X:.6,Y:.78}}});
const reader=new PdfLookup(pdf_focus({Context:note}),async()=>({
	Pages:96,Version:"a".repeat(64),check(){},text:async()=>"",image:async()=>jpeg,
	focus:async (page,Rotation,area)=>({Url:jpeg,Region:{...area,PageHeight:800,PageWidth:500,Scale:1,Rotation}}),
	outline:async()=>({outline:[{title:"定理 1.5 Earlier chapter",page:6,depth:0}],has_bookmarks:true})
}));
const pageOrder=[74,6,96], entries=[];
const forward=page=>ForwardPdfImage.replace("page:N","page:"+page);
// Same text probe, directory, numbered lookup and four images as 3.4,
// but one code-mode batch can serve several explicit page requests.
const actions=[
	'text(await tools.obsidian_pdf_read({action:"read"}));\n'+
	'text(await tools.obsidian_pdf_read({action:"outline"}));\n'+
	'text(await tools.obsidian_pdf_read({action:"locate",query:"定理 1.5"}));\n'+
	ForwardPdfImage.replace('action:"image",page:N','action:"focus",with_outline:true'),
	pageOrder.map(n=>"{"+forward(n)+"}").join("\n")
];
const last=actions.length+1;
const skill=join(root,"skills","math-writing","SKILL.md");
mkdirSync(join(root,"skills","math-writing"),{recursive:true});
writeFileSync(skill,"---\nname: math-writing\ndescription: Offline protocol fixture\n---\nUse the supplied page.");
let count=0, child, peer, thread, turn;
const done=Promise.withResolvers();
done.promise.catch(()=>{});
const server=createServer(async(req,res)=>{
	if(req.method!=="POST" || !req.url.endsWith("/responses")) { res.writeHead(404);res.end();return; }
	try
	{
		const parts=[];
		for await(const chunk of req) { parts.push(chunk); }
		const buf=Buffer.concat(parts);
		const q=JSON.parse((req.headers["content-encoding"]==="zstd"?zstdDecompressSync(buf):buf).toString());
		const n=++count, tools=q.tools??q.input.find(i=>i.type==="additional_tools")?.tools??[];
		assert.ok(n<=last);
		if(n===1)
		{
			assert.ok(tools.some(t=>t.name===PdfReadTool.name ||
				t.name==="functions" && t.tools?.some(f=>f.name==="exec" && f.description?.includes("obsidian_pdf_read(args:"))));
			assert.ok(!JSON.stringify(q).includes(jpeg));
		}
		const out=q.input.findLast(i=>["function_call_output","custom_tool_call_output"].includes(i.type))?.output;
		if(n===2)
		{
			for(const token of ["empty_text_pages","Earlier chapter","locations","书签","directory"]) { assert.ok(JSON.stringify(out).includes(token),token); }
		}
		if(n>=2)
		{
			assert.ok(Array.isArray(out) && out.filter(c=>c.type==="input_image" && c.image_url===jpeg).length===(n===2?1:3),
				"Expected the JPEG as a structured image in the next request, not text");
			assert.ok(!out.some(c=>c.text?.includes(jpeg)));
		}
		// Execute only the built-in example. Tool results, document content and
		// any outside input are never treated as an executable script.
		const id="resp_"+n, item=n<last ?
			{type:"custom_tool_call",id:"ct_"+n,call_id:"call_"+n,namespace:"functions",name:"exec",
				input:actions[n-1],status:"completed"} :
			{type:"message",role:"assistant",id:"msg_"+last,content:[{type:"output_text",text:"done",annotations:[]}],status:"completed"};
		res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-cache"});
		const send=(type,fields)=>res.write("event: "+type+"\ndata: "+JSON.stringify({type,...fields})+"\n\n");
		send("response.created",{response:{id,object:"response",status:"in_progress",output:[]}});
		send("response.output_item.added",{output_index:0,item:{...item,status:"in_progress",...(n===last?{content:[]}:{input:""})}});
		if(n<last) { send("response.custom_tool_call_input.delta",{item_id:item.id,output_index:0,delta:item.input}); }
		else { send("response.output_text.delta",{item_id:item.id,output_index:0,content_index:0,delta:"done"}); }
		send("response.output_item.done",{output_index:0,item});
		send("response.completed",{response:{id,object:"response",status:"completed",model,output:[item],usage:{input_tokens:100,output_tokens:8,total_tokens:108}}});
		res.end();
	}
	catch(e) { res.end();done.reject(e); }
});

const timer=setTimeout(()=>done.reject(Error("Loopback timeout")),30000);
try
{
	server.listen(0,"127.0.0.1");
	await once(server,"listening");
	const env=Object.fromEntries(["PATH","TEMP","TMP","SystemRoot","ComSpec","PATHEXT","WINDIR","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS"]
		.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
	Object.assign(env,{CODEX_HOME:root,HOME:root,USERPROFILE:root,NO_PROXY:"127.0.0.1,localhost",RUST_LOG:"error"});
	const config=['model_provider="testonly"','model_providers.testonly.name="Loopback"',
		'model_providers.testonly.base_url="http://127.0.0.1:'+server.address().port+'/v1"',
		'model_providers.testonly.wire_api="responses"',"model_providers.testonly.requires_openai_auth=false",
		"model_providers.testonly.supports_websockets=false","check_for_update_on_startup=false","analytics.enabled=false",'model="'+model+'"'];
	child=spawn(cli,["app-server","--listen","stdio://",...config.flatMap(x=>["-c",x])],
		{cwd:root,env,windowsHide:true,stdio:["pipe","pipe","ignore"]});
	child.on("error",done.reject);
	child.on("exit",()=>{peer?.close();done.reject(Error("CLI closed early"));});
	peer=new JsonRpcPeer(s=>child.stdin.write(s),async msg=>{
		const p=msg.params;
		try
		{
			if(msg.method==="item/tool/call")
			{
				assert.equal(p.tool,PdfReadTool.name);assert.equal(p.threadId,thread);assert.equal(p.turnId,turn);
				const a=await reader.run(p.arguments,true,()=>p.threadId===thread && p.turnId===turn);
				entries.push([a.Entry.Kind,a.Entry.Outcome,a.Refs.length,a.Entry.Page]);
				if(p.arguments.action==="focus") { assert.ok(a.Entry.Partial && a.Refs[0].ImageKind==="region"); }
				if(p.arguments.action==="locate") { assert.ok(a.Entry.Locator && a.Refs.length===0); }
				if(p.arguments.action==="read") { assert.ok(JSON.parse(a.Result.contentItems[0].text).next_if_needed.endsWith(forward(74))); }
				peer.send({id:msg.id,result:a.Result});
			}
			else if(msg.method==="turn/completed") { assert.equal(p.turn.status,"completed");done.resolve(); }
			else if(msg.id!=null) { throw Error("Unexpected server request: "+msg.method); }
		}
		catch(e) { done.reject(e); }
	},done.reject);
	child.stdout.on("data",b=>peer.feed(b));
	await peer.request("initialize",{clientInfo:{name:"obsidian_codex_sidebar",title:"Obsidian Codex Sidebar",version},capabilities:{experimentalApi:true}},7000);
	peer.send({method:"initialized",params:{}});
	const start=await peer.request("thread/start",{model,cwd:root,ephemeral:true,dynamicTools:[ObsidianTool,history_read_tool(true),PdfReadTool],
		approvalPolicy:"on-request",approvalsReviewer:"user",sandbox:"read-only",developerInstructions:PdfReadPolicy},8000);
	thread=start.thread.id;
	assert.equal(start.thread.ephemeral,true);
	const input=skill_input("这个怎么算的？ "+position_prompt(note),{type:"skill",name:"math-writing",path:skill});
	turn=(await peer.request("turn/start",{threadId:thread,model,input},8000)).turn.id;
	await done.promise;
	assert.equal(count,last);
	assert.deepEqual(entries,[["pdf-text","empty",0,74],["pdf-search","returned",0,undefined],["pdf-search","returned",0,undefined],
		["pdf-image","returned",1,74],...pageOrder.map(p=>["pdf-image","returned",1,p])]);
	console.log(JSON.stringify({version,turns:1,loopbackRequests:count,entries,receivedImage:true}));
}
finally
{
	clearTimeout(timer);reader.close();peer?.close();server.closeAllConnections();server.close();
	if(child?.pid && child.exitCode===null && child.signalCode===null)
	{
		// Allow the app-server to close its helpers and release the disposable
		// profile on Windows. Only terminate this fixture's child if EOF stalls.
		const closed=once(child,"close"), timer=setTimeout(()=>child.kill(),3000);
		try { child.stdin.end();await closed; }
		finally { clearTimeout(timer); }
	}
	rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:300});
}
