import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { BookStore } from "../src/pdf/book-store";
import { BookTurn, message_index, page_labels } from "../src/pdf/book-turn";
import { calibrate, from_outline, printed_locations, book_hints } from "../src/pdf/textbook";
import { PdfLookup } from "../src/pdf/lookup";
import { record_read } from "../src/reading-log";
import { math_navigation } from "../src/interactive/math-navigation";
import { neighbours } from "../src/interactive/dependencies";
import { earlier_citations } from "../src/interactive/math-references";
import { returned_pages } from "../src/interactive/pdf-reading";
import type { ChatMessage } from "../src/history";

const Identity={Scope:"device:vault",Version:"d".repeat(64),Path:"教材/投影.pdf",Pages:46};
const A="定义 1.3（PDF 第 4 页）",B="引理 2.1（PDF 第 9 页）",C="引理 2.2（PDF 第 10 页）",
 D="定理 3.4（PDF 第 17 页）",E="式 (5.5)（PDF 第 45 页）";
const Prose="由"+A+"得到"+B+"，再由"+B+"和"+C+"推出"+D+"。利用"+D+"得到"+E+"。";
const Reply:ChatMessage={Id:"a",TurnId:"a",Role:"assistant",Phase:"final_answer",Text:Prose,CompletionStatus:"completed"};
function question():ChatMessage
{
 const U:ChatMessage={Id:"u",TurnId:"a",Role:"user",Text:"PRIVATE_QUESTION",Reading:{Mode:"local",schemaVersion:1,Entries:[]},Sources:[]};
 for(const Page of [45,17,9,4,10]){
  record_read(U,{Kind:"pdf-image",Page,Outcome:"returned"},Identity.Version);
  U.Sources!.push({Kind:"pdf",Id:"page"+Page,Host:"desktop-read",Page,ImageKind:"page",Path:Identity.Path,PathExact:true,Version:Identity.Version,
   Purpose:"read",VersionKind:"pdf-bytes",CapturedAt:"time",Truncated:false});
 }
 return U;
}

test("ordinary prose forms a linear preview or a branching graph with prerequisites and reverse uses, not co-occurrence",()=>{
 const U=question(), nav=(T:string)=>math_navigation(T,U,U.Sources!);
 const line=nav("由"+A+"得到"+D+"，再由"+D+"推出"+E+"。");
 assert.deepEqual(line.Chains.map(P=>P.map(N=>N.Ref.Page)),[[4,17,45]]);
 const graph=nav(Prose);
 assert.equal(graph.Edges.length,4);assert.equal(graph.Chains.length,0);
 const center=neighbours(graph.Edges,"定理 3.4");
 assert.deepEqual(center.Bases.map(X=>X.From),["引理 2.1","引理 2.2"]);assert.equal(center.Uses[0].To,"式 5.5");
 assert.ok(center.Bases.every(V=>V.Evidence?.includes("推出")));
 assert.deepEqual(nav(D+"用到了"+B+"和"+C+"。").Edges.map(X=>X.From),["引理 2.1","引理 2.2"]);
 const W="由[[教材/投影.pdf#page=9|引理 2.1]]和[[教材/投影.pdf#page=10|引理 2.2]]得到"+D+"。";
 assert.deepEqual(nav(W).Edges.map(X=>X.From),["引理 2.1","引理 2.2"]);
 assert.deepEqual(nav(W.replace("教材/","其他/")).Edges,[]);
 assert.deepEqual(nav("由开映射定理（PDF 第 9 页）得到有界逆定理（PDF 第 10 页）。").Edges.map(V=>[V.From,V.To]),[["开映射定理","有界逆定理"]]);
 for(const t of ["不能由"+B+"推出"+D,"由"+B+"推出"+D+"吗？",B+"和"+D,"如果由"+B+"推出"+D,
  "由"+B+"和引理 2.9推出"+D,"~~~\n由"+B+"推出"+D+"\n~~~","由"+B.replace("第 9 页","第 8 页")+"推出"+D]){
  assert.equal(nav(t).Edges.length,0,t);
 }
 assert.equal(message_index(U,{...Reply,CompletionStatus:"interrupted"},Identity).Links,undefined);
});

test("a validated dependency map can join cited pages, but arbitrary diagrams, unseen endpoints and contradictory page labels cannot",()=>{
 const nodes=[["a","定义 1.3",4],["b","引理 2.1",9],["c","引理 2.2",10],["d","定理 3.4",17],["e","式 (5.5)",45]].map(([id,symbol,page])=>
  ({id,symbol,meaning:"PDF 第 "+page+" 页：具体说明。"}));
 const edges=[["a","b"],["b","d"],["c","d"],["d","e"],["a","e"]].map(([from,to])=>({from,to,label:"提供计算条件"}));
 const U=question();
 const head="由**定义 1.3（加权配对）**（[[教材/投影.pdf#page=4|PDF 第 4 页]]），引理 2.1、引理 2.2、定理 3.4 及式 (5.5) 见下图。";
 const raw=(title:string,N=nodes,E=edges)=>head+"\n\n~~~codex-ui\n"+JSON.stringify({schemaVersion:1,plots:[],symbols:[],relations:[{id:"pr",title,nodes:N,edges:E}]})+"\n~~~";
 const nav=(s:string)=>math_navigation(s,U,U.Sources!);
 const title="定理 3.4 的证明依赖关系";
 assert.equal(nav(raw(title)).Edges.length,5);
 assert.equal(nav(raw("线性空间与映射")).Edges.length,0);
 assert.equal(nav(raw(title).slice(0,-4)).Edges.length,0);
 assert.equal(nav(raw(title,nodes,[{from:"missing",to:"d",label:"未定位"}])).Edges.length,0);
 assert.equal(nav(raw(title,nodes.map(n=>n.id==="d"?{...n,meaning:"PDF 第 44 页"}:n))).Edges.length,2);
 assert.equal(nav(raw(title,nodes.map(n=>n.id==="a"?{...n,meaning:"PDF 第 17 页"}:n))).Links.has("定义 1.3"),false);
 assert.equal(nav("### 1. 引理 2.1（正定性）\n\n出处：[[教材/投影.pdf#page=9|PDF 第 9 页]]。").Links.get("引理 2.1")?.Ref.Page,9);
});

test("textbook index survives restart and >128 turns, matches versions, and contains references not chat bodies or auto-approved dependencies",async()=>{
 const Factory=new IDBFactory(), DB=new BookStore(Factory), U=question(), warnings:string[]=[];
 const B=new BookTurn(DB,Identity.Scope,Identity.Path,S=>warnings.push(S));
 const doc={...Identity,check(){},async text(){return "";},async image(){return "data:image/PRIVATE_IMAGE";},
  async labels(){return [{Actual:45,Number:43}];},
  async outline(){return {has_bookmarks:true,outline:[{title:"第三章 逼近",page:17,depth:0},{title:"定理 3.4 投影",page:17,depth:1}]};}};
 const l=new PdfLookup({Path:Identity.Path,Page:45},async()=>doc,undefined,B);
 const r=await l.run({action:"image",with_outline:true},true,()=>true);
 assert.equal(JSON.parse((r.Result.contentItems[0] as any).text).directory.outline.length,2);
 assert.equal(r.Refs.length,1);
 await B.complete(U,Reply);l.close();DB.close();assert.deepEqual(warnings,[]);
 const Old:ChatMessage[]=[U,Reply,...Array.from({length:150},(_,I)=>({Id:"m"+I,Text:"later",Role:"user" as const}))];
 assert.deepEqual([...earlier_citations(Old,Identity.Path,Identity.Version).get("定义 1.3")!],[4]);
 const Fresh=new BookStore(Factory),Record=await Fresh.read(Identity);
 assert.equal(Record.Data.Locations.length,5);assert.equal(Record.Data.Links.length,4);
 assert.equal(Record.Data.Chapters.length,2);
 assert.doesNotMatch(JSON.stringify(Record.Data),/PRIVATE_|data:image|Evidence|推出/);
 assert.equal(book_hints(Record.Data,17).confirmed.length,0);
 const reviewed=await Fresh.update(Record,Data=>{Data.Links[1].Confirmed=true;});
 assert.equal(book_hints(reviewed.Data,17).confirmed.length,1);
 let pageCalls=0;
 const other=new PdfLookup({Path:Identity.Path,Page:17},async()=>({...doc,outline:undefined,async text(){pageCalls++;return "";}}),
  undefined,new BookTurn(Fresh,Identity.Scope,Identity.Path,()=>{}));
 const located=await other.run({action:"locate",query:"定义 1.3"},false,()=>true);
 assert.deepEqual(JSON.parse((located.Result.contentItems[0] as any).text).locations,[{page:4,via:["教材索引"]}]);
 assert.equal(located.Refs.length,0);assert.equal(pageCalls,0);
 const mapped=await other.run({action:"index",printed:43},false,()=>true);
 const Hint=JSON.parse((mapped.Result.contentItems[0] as any).text);
 assert.equal(Hint.mapping[0].page,45);assert.equal(Hint.confirmed.length,1);
 const Empty:ChatMessage={...U,Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
 record_read(Empty,mapped.Entry,mapped.Version);
 assert.equal(returned_pages(Empty,U.Sources!).size,0);
 for(const Alt of [{Version:"9".repeat(64)},{Path:"别处/投影.pdf"},{Scope:"api:provider"}]){
  const R=await Fresh.read({...Identity,...Alt});assert.equal(R.Data.Locations.length,0);
 }
 const Device2=await new BookStore(new IDBFactory()).read(Identity);assert.equal(Device2.Data.Locations.length,0);
 Fresh.close();
});

test("concurrent discoveries do not undo a user's review, and a late turn cannot repopulate a paused or cleared book",async()=>{
 const DB=new BookStore(new IDBFactory()),Lease=await DB.read(Identity);
 const delta=message_index(question(),Reply,Identity);
 await DB.merge(Lease,delta);
 await DB.update(Lease,D=>{D.Links[0].Confirmed=true;D.Links[1].Confirmed=false;});
 const Again=await DB.merge(Lease,delta);
 assert.equal(Again.Data.Links[0].Confirmed,true);assert.equal(Again.Data.Links[1].Confirmed,false);
 const Previous=await DB.read({...Identity,Version:"f".repeat(64)});
 await DB.merge(Previous,from_outline([{title:"第一章",depth:0,page:3}]));
 const Paused=await DB.control(Again,"pause");
 await assert.rejects(DB.merge(Lease,delta),/切换/);await assert.rejects(DB.merge(Paused,delta),/暂停/);
 const Enabled=await DB.control(Paused,"enable");
 assert.equal(Enabled.Data.Links.length,4);
 await DB.control(Enabled,"clear");
 await assert.rejects(DB.merge(Enabled,delta),/切换/);
 assert.equal((await DB.read(Previous)).Data.Chapters.length,0);assert.equal((await DB.read(Identity)).Data.Links.length,0);
 await assert.rejects(DB.read({...Identity,Path:"../elsewhere.pdf"}));
 DB.close();
});

test("printed folios respect explicit observations, PDF labels, uncertain offsets and restarts",async()=>{
 const DB=new BookStore(new IDBFactory()),D=(await DB.read(Identity)).Data;
 D.PageLabels=page_labels(["i","ii","1","2","1"],5);
 assert.deepEqual(printed_locations(D,1).map(X=>X.page),[3,5]);
 calibrate(D,10,8);assert.deepEqual(printed_locations(D,8),[{page:10,via:"手动核对"}]);
 assert.match(printed_locations(D,13)[0].via,/估算/);
 calibrate(D,20,10);assert.deepEqual(printed_locations(D,12).map(X=>X.page),[14,22]);
 calibrate(D,20,null);assert.equal(printed_locations(D,12).length,1);
 assert.throws(()=>calibrate(D,0,4));DB.close();
});
