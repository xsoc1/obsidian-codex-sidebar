import { test } from "node:test";
import assert from "node:assert/strict";
import { load_state_file, write_state_file, type StateFiles } from "../src/runtime/state-store";
import { hydrate_session, rename_history } from "../src/runtime/state-pages";
import { snapshot_writer } from "../src/runtime/session-persistence";
import { client_sync } from "../src/sync/types";

function fixture()
{
	const Sync = client_sync("local:test");
	for(let I=0; I<35; I++)
	{
		Sync.Operations.push({Id:"operation-"+I, Status:"completed", Scope:Sync.Scope, Attempted:true, SessionId:"s1", MessageId:"m"+I,
			Input:{Prompt:"条件 "+I}, Request:{input:[{type:"text",text:"推导 "+I}]}, Result:{turn:{id:"t"+I}}, Digest:"original"+I});
	}
	return {
		SchemaVersion:2, ActiveId:"s0", Settings:{Model:"synthetic",Effort:"high",Fast:true}, Sync,
		Sessions:Array.from({length:8},(_,I)=>({Id:"s"+I,Title:"引理 "+I,ThreadId:null,Messages:
			Array.from({length:140},(_,J)=>({Id:"m"+J,Role:J%2?"assistant":"user",Text:"原文 "+I+":"+J,TurnId:"t"+J,
				...(J===0?{Sources:[{Path:"A.md"}],Context:{Path:"A.md",Text:"原文"}}:{})}))}))
	};
}

function memory(MapValue = new Map<string,string>())
{
	const Writes:string[]=[], Reads:string[]=[];
	const Files:StateFiles={
		async exists(P){return MapValue.has(P);},
		async read(P){Reads.push(P); if(!MapValue.has(P)){throw Error("missing page");} return MapValue.get(P)!;},
		async write(P,V){Writes.push(P);MapValue.set(P,V);}
	};
	return {Files,Writes,Reads,MapValue};
}

test("paged migration preserves v2, cold snapshots, navigation, immutable operation evidence and current controls",async()=>
{
	const S=fixture(), Raw=JSON.stringify(S), F=memory(new Map([["live",Raw]]));
	const Loaded=await load_state_file(F.Files,"live","v1");
	await write_state_file(F.Files,"live",Loaded);
	assert.equal(F.MapValue.get("live.pre-pages.json"),Raw);
	assert.equal(JSON.parse(F.MapValue.get("live")!).SchemaVersion,3);
	const G=memory(F.MapValue);
	const Restart=await load_state_file(G.Files,"live","v1",true);
	assert.deepEqual(Restart.Sessions[0],S.Sessions[0]);
	assert.equal(Restart.Sessions[1].StoredPages.length,2);
	assert.deepEqual(Restart.Sync,S.Sync);
	assert.equal(G.Reads.filter(P=>P.includes(".part-")).length,5);
	rename_history(Restart.Sessions[1],"A.md","B.md");
	await snapshot_writer(G.Files,"live",Restart)();
	G.Writes.length=0;
	await snapshot_writer(G.Files,"live",Restart,undefined,{Kind:"focus",Id:"s1"})();
	await snapshot_writer(G.Files,"live",Restart,undefined,{Kind:"controls",Id:"s1",Value:{Model:"next",Fast:false,Effort:"low"}})();
	assert.ok(G.Writes.every(P=>!P.includes(".part-")));
	const Reload=await load_state_file(G.Files,"live","v1",true);
	assert.equal(Reload.Settings.Model,"next"); assert.equal(Reload.ActiveId,"s1");
	assert.equal(Reload.Sessions[1].Messages[0].Sources[0].CurrentPath,"B.md");
	assert.equal(Reload.Sessions[1].Messages[0].Context.Path,"A.md");
	assert.deepEqual(Reload.Sessions[0].Messages,[]);
	const All=await load_state_file(G.Files,"live","v1");
	assert.equal(All.Sessions.length,8);assert.ok(All.Sessions.every((V:any)=>V.Messages.length===140&&!V.StoredPages));
	assert.deepEqual(All.Sync.Operations,S.Sync.Operations);
});

test("a stream checkpoint can be resumed without copying history or a future terminal receipt",async()=>
{
	const F=memory(), S:any=fixture();
	await write_state_file(F.Files,"live",S);
	const Last=S.Sessions[0].Messages.at(-1);
	Last.Text="第一步"; S.Sync.Operations[0].Result={notDurable:true};
	F.Writes.length=0;
	await snapshot_writer(F.Files,"live",S,()=>S,{Kind:"stream",Id:"s0",MessageId:Last.Id})();
	assert.ok(F.Writes.every(P=>!P.includes(".part-")));
	const T=await load_state_file(F.Files,"live","v1",true);
	assert.equal(T.Sessions[0].Messages.at(-1).Text,"第一步");
	assert.ok(!T.Sync.Operations[0].Result.notDurable);
	T.Sessions[0].Messages.at(-1).CompletionStatus="completed";
	T.Sessions[0].Messages.at(-1).Text="完整答案";
	await snapshot_writer(F.Files,"live",T)();
	assert.deepEqual(JSON.parse(F.MapValue.get("live")!).Fragments,[]);
	const Reopen=await load_state_file(F.Files,"live","v1");
	assert.equal(Reopen.Sessions[0].Messages.at(-1).Text,"完整答案");
	assert.deepEqual(Reopen.Sessions[3],S.Sessions[3]);
});

test("failed page writes, missing or tampered pages and stale windows never erase the last durable bodies",async()=>
{
	const F=memory(), S=fixture();
	await write_state_file(F.Files,"live",S);
	const Before=F.MapValue.get("live"), G=memory(F.MapValue);
	const Stale=await load_state_file(G.Files,"live","v1",true);
	const Write=F.Files.write;
	F.Files.write=async(P,V)=>Write(P,P.includes(".part-")?V.slice(0,-1):V);
	const T=structuredClone(S); T.Sessions[0].Messages[0].Text="changed";
	await assert.rejects(write_state_file(F.Files,"live",T),/读回/);
	assert.equal(F.MapValue.get("live"),Before);
	assert.deepEqual(await load_state_file(F.Files,"live","v1"),S);
	F.Files.write=Write;
	await write_state_file(F.Files,"live",T);
	await assert.rejects(snapshot_writer(G.Files,"live",Stale,undefined,{Kind:"focus",Id:"s1"})(),/其他窗口/);
	const H=memory(F.MapValue), Current=await load_state_file(H.Files,"live","v1",true);
	const Cold=Current.Sessions[2], Key="live.part-"+Cold.StoredPages[1].Key+".json";
	const Original=F.MapValue.get(Key)!;
	F.MapValue.set(Key,Original+" ");
	await assert.rejects(hydrate_session(H.Files,"live",Cold),/缺失|变化/);
	assert.equal(Cold.Messages.length,0); assert.ok(Cold.StoredPages);
	F.MapValue.set(Key,Original);
	await hydrate_session(H.Files,"live",Cold);assert.deepEqual(Cold,T.Sessions[2]);
});

test("interrupt before publishing a directory is recovered, original v2 and untouched pages are preserved",async()=>
{
	const Raw=JSON.stringify(fixture()), F=memory(new Map([["live",Raw]]));
	const S=await load_state_file(F.Files,"live","v1");
	const Write=F.Files.write;
	F.Files.write=async(P,V)=>{if(P==="live"){throw Error("interrupted");}await Write(P,V);};
	await assert.rejects(write_state_file(F.Files,"live",S),/interrupted/);
	assert.equal(F.MapValue.get("live"),Raw);
	const G=memory(F.MapValue);
	assert.deepEqual(await load_state_file(G.Files,"live","v1"),S);
	G.Writes.length=0;
	for(let I=0;I<5;I++)
	{
		S.Sessions[0].Messages[1].Text="revised "+I;
		await write_state_file(G.Files,"live",S);
		assert.deepEqual(await load_state_file(G.Files,"live","v1"),S);
	}
	assert.equal(new Set(G.Writes.filter(P=>P.includes(".part-"))).size,4);
	assert.equal(G.MapValue.get("live.pre-pages.json"),Raw);
});

test("recovery of an interrupted upgrade checks inactive pages before replacing the v2 file", async () =>
{
	const S=fixture(), Raw=JSON.stringify(S), F=memory(new Map([["live",Raw]]));
	const Loaded=await load_state_file(F.Files,"live","old");
	const Write=F.Files.write;
	F.Files.write=async(P,V)=>{ if(P==="live"){throw Error("interrupted");} await Write(P,V); };
	await assert.rejects(write_state_file(F.Files,"live",Loaded),/interrupted/);
	const Head=JSON.parse(F.MapValue.get("live.save.stage.json")!);
	const Directory=JSON.parse(F.MapValue.get("live.part-"+Head.Key+".json")!);
	const Part="live.part-"+Directory.Sessions.at(-1).StoredPages[0].Key+".json";
	F.MapValue.delete(Part);
	await assert.rejects(load_state_file(memory(F.MapValue).Files,"live","old",true),/missing page/);
	assert.equal(F.MapValue.get("live"),Raw);
});

test("re-upgrade after using a compatibility copy keeps both v2 originals", async () =>
{
	const S=fixture(), Raw=JSON.stringify(S), F=memory(new Map([["live",Raw]]));
	await write_state_file(F.Files,"live",S);
	S.Sessions[1].Messages[0].Text="added in original build";
	const Second=JSON.stringify(S);
	F.MapValue.set("live",Second);
	const G=memory(F.MapValue);
	await write_state_file(G.Files,"live",await load_state_file(G.Files,"live","legacy"));
	assert.equal(G.MapValue.get("live.pre-pages.json"),Raw);
	assert.ok([...G.MapValue].some(([K,V])=>K.startsWith("live.pre-pages-") && V===Second));
	assert.deepEqual(await load_state_file(G.Files,"live","legacy"),S);
});

test("usage updates are session-scoped and terminal text wins over queued deltas", async () =>
{
	const S:any=fixture(), F=memory();
	const Reply=S.Sessions[0].Messages.at(-1);
	Reply.CompletionStatus="completed"; Reply.Text="terminal";
	await write_state_file(F.Files,"live",S);
	const Late=structuredClone(S);
	const M=Late.Sessions[0].Messages.at(-1);
	delete M.CompletionStatus; M.Text="late";
	await snapshot_writer(F.Files,"live",Late,()=>Late,{Kind:"stream",Id:"s0",MessageId:M.Id})();
	for(const Id of ["s0","s1","s0"])
	{
		const U={modelContextWindow:1024,last:{totalTokens:Id==="s0"?35:12,inputTokens:10,outputTokens:Id==="s0"?25:2},total:{totalTokens:49}};
		await snapshot_writer(F.Files,"live",S,undefined,{Kind:"usage",Id,Value:{Id, Value:U}})();
	}
	const R=await load_state_file(F.Files,"live","legacy");
	assert.equal(R.Sessions[0].Messages.at(-1).Text,"terminal");
	assert.equal(R.Sessions[0].Usage.last.totalTokens,35);
	assert.equal(R.Sessions[1].Usage.last.totalTokens,12);
});
