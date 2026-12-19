import { test } from "node:test";
import assert from "node:assert/strict";
import { session_choices, SessionShelf } from "../src/session-shelf";
import { NoteSessions } from "../src/note-sessions";
import { new_session, type ChatSession } from "../src/sessions";

function local()
{
	const Data = new Map<string,string>();
	return { Data, getItem:(Key:string)=>Data.get(Key)??null, setItem:(Key:string,V:string)=>{Data.set(Key,V);} };
}

test("empty history stays hidden, not removed; paged content, pending operations, explicit drafts and same-title paths are discoverable",()=>{
	const Store=local(), Shelf=new SessionShelf(Store,"desktop");
	const A:ChatSession={...new_session("引理"),StoredPages:[{Key:"p",Count:12,Digest:"x"}]};
	const B:ChatSession={...new_session("引理"),Messages:[{Id:"1",Text:"?",Role:"user"}]};
	const E:ChatSession={...new_session("空笔记"),StoredPages:[]}, U=new_session(), V=new_session();
	const State={Sessions:[A,B,U,V,...Array.from({length:336},()=>new_session()),E],ActiveId:B.Id,
		Sync:{History:{[U.Id]:{Status:"unloaded"}},Operations:[{Status:"submission-unknown",SessionId:V.Id}]} as any};
	const Links=[{Path:"A/引理.md",SessionId:A.Id},{Path:"B/引理.md",SessionId:B.Id}];
	const Before=JSON.stringify(State);
	const list=(Search="",All=false)=>session_choices(State,B,Shelf,Links,Search,All);
	assert.equal(list().length,4);
	assert.ok(session_choices(State,B,Shelf,Links,"",false,new Set([E.Id])).some(C=>C.Id===E.Id && C.Label.startsWith("草稿")));
	assert.equal(list("",true).length,341);
	assert.deepEqual(list("A/引理").map(C=>C.Id),[A.Id]);
	assert.equal(list("空笔记")[0].Id,E.Id);
	assert.ok(list().some(C=>C.Label==="B/引理.md"));
	Shelf.visit(A.Id); assert.equal(list()[0].Id,A.Id);
	Shelf.pin(B.Id); assert.equal(list()[0].Id,B.Id);
	assert.equal(new SessionShelf(Store,"desktop").Data.Pinned[0],B.Id);
	assert.equal(new SessionShelf(Store,"other").Data.Pinned.length,0);
	Shelf.stage("draft","D.md"); Shelf.draft("draft",true);
	assert.ok(list("D.md").some(C=>C.Id==="draft"));
	Shelf.move("D.md","Moved.md"); assert.equal(list("Moved.md")[0].Id,"draft");
	Shelf.move("Moved.md",null); assert.equal(Shelf.Data.Drafts[0].Path,null);
	Shelf.remove(B.Id); assert.equal(Shelf.Data.Pinned.length,0);
	assert.equal(JSON.stringify(State),Before);
});

test("a stale association cannot keep rerouting, and a discarded temporary draft leaves no pinned phantom",async()=>{
	const Store=local(), Key="codex-sidebar-note-sessions:v1:fixture:desktop";
	Store.setItem(Key,JSON.stringify({schemaVersion:1,Enabled:true,Links:[{Path:"a.md",SessionId:"old-id"}]}));
	let Id="",activations=0;
	const R=new NoteSessions(Store,"fixture","desktop",{active:()=>Id,exists:()=>false,changed(){},blocked:()=>"",
		activate:async(id,path)=>{Id=id;activations++;R.Shelf.stage(id,path);}});
	R.observe("a.md");await R.flush();R.Shelf.draft(Id,true);R.Shelf.pin(Id);
	await R.flush();await R.flush();assert.equal(activations,1);
	R.Shelf.draft(Id,false);assert.deepEqual(R.Shelf.Data.Pinned,[]);
	assert.equal(R.Data.Links[0].SessionId,"old-id");
});
test("the 2001st real association is admitted; prior links and unknown navigation records survive",async()=>{
	const Store=local(), Key="codex-sidebar-note-sessions:v1:fixture:desktop";
	const Links=Array.from({length:2000},(_,I)=>({Path:I+".md",SessionId:String(I)}));
	Store.setItem(Key,JSON.stringify({schemaVersion:1,Enabled:true,Links}));
	Store.setItem(Key+":shelf",'{"version":2}');
	const R=new NoteSessions(Store,"fixture","desktop",{active:()=>"add",exists:()=>true,changed(){},blocked:()=>"",activate:async()=>{}});
	R.observe("more.md"); R.bind_current(); assert.equal(R.Data.Links.length,2001);
	assert.deepEqual(JSON.parse(Store.getItem(Key)!).Links.slice(0,-1),Links);
	assert.throws(()=>R.Shelf.pin("add"),/保留/); assert.equal(Store.getItem(Key+":shelf"),'{"version":2}');
});
