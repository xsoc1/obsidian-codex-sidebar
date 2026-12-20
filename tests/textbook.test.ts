import { test } from "node:test";
import assert from "node:assert/strict";
import { IDBFactory } from "fake-indexeddb";
import { BookStore, stored_book } from "../src/pdf/book-store";
import { BookTurn, message_index, page_labels } from "../src/pdf/book-turn";
import { calibrate, from_outline, printed_locations, book_hints } from "../src/pdf/textbook";
import { PdfLookup } from "../src/pdf/lookup";
import { record_read } from "../src/reading-log";
import { math_navigation } from "../src/interactive/math-navigation";
import { neighbours } from "../src/interactive/dependencies";
import { earlier_citations } from "../src/interactive/math-references";
import { returned_pages } from "../src/interactive/pdf-reading";
import type { ChatMessage } from "../src/history";
import { interactive_output, validate_interactive } from "../src/interactive/protocol";
import { reading_instructions } from "../src/interactive/rules";
import { client_instructions, DefaultInstructions, snapshot_instructions } from "../src/prompt";
import { find_concepts } from "../src/pdf/concepts";

const Identity={Scope:"device:vault",Version:"d".repeat(64),Path:"教材/投影.pdf",Pages:46};
const A="定义 1.3（PDF 第 4 页）",B="引理 2.1（PDF 第 9 页）",C="引理 2.2（PDF 第 10 页）",
 D="定理 3.4（PDF 第 17 页）",E="式 (5.5)（PDF 第 45 页）";
const Prose="由"+A+"得到"+B+"，再由"+B+"和"+C+"推出"+D+"。利用"+D+"得到"+E+"。";
const Reply:ChatMessage={Id:"a",TurnId:"a",Role:"assistant",Phase:"final_answer",Text:Prose,CompletionStatus:"completed"};
function question(Observed=[45,17,9,4,10]):ChatMessage
{
 const U:ChatMessage={Id:"u",TurnId:"a",Role:"user",Text:"PRIVATE_QUESTION",Reading:{Mode:"local",schemaVersion:1,Entries:[]},Sources:[]};
 for(const Page of Observed){
  record_read(U,{Kind:"pdf-image",Page,Outcome:"returned"},Identity.Version);
  U.Sources!.push({Kind:"pdf",Id:"page"+Page,Host:"desktop-read",Page,ImageKind:"page",Path:Identity.Path,PathExact:true,Version:Identity.Version,
   Purpose:"read",VersionKind:"pdf-bytes",CapturedAt:"time",Truncated:false});
 }
 return U;
}

const Passage="引理 2.1 保证配对正定，再用引理 2.2 的投影公式，就得到定理 3.4。式 (3.6) 是其中的第二步。";
const Network={
 nodes:[
  {id:"inner",label:"引理 2.1",page:9,terms:["内积","正定性"]},
  {id:"proj",label:"引理 2.2",page:10,aliases:["一维投影"]},
  {id:"best",label:"定理 3.4",page:17,through:19,aliases:["最佳逼近","最优逼近"],terms:["距离最小","误差最小"],symbols:[{symbol:"T(f)",meaning:"最佳逼近系数"}]},
  {id:"step",label:"式 (3.6)",page:18,owner:"best"}
 ],
 edges:[
  {from:"inner",to:"best",kind:"condition",reason:"提供正定性"},
  {from:"proj",to:"best",kind:"basis"},{from:"best",to:"step",kind:"application"}
 ]
};
const protocol=(Map:unknown,Text=Passage)=>Text+"\n\n~~~codex-ui\n"+JSON.stringify({schemaVersion:1,symbols:[],plots:[],math:Map})+"\n~~~";

test("the same typed protocol is offered for local and API chat, independently of saved instructions",()=>{
 for(const W of [client_instructions(DefaultInstructions,null),snapshot_instructions("保留语气","",true)]){
  const Text=reading_instructions(W);
  assert.match(Text,/focus\/math 是可选字段/);assert.equal(Text.split("教材导航 math").length,2);
  const Example=Text.split("示例（不要套用页码）：")[1].split("\n")[0];
  assert.equal(validate_interactive(JSON.parse(Example)).math?.edges.length,2);
 }
 assert.doesNotMatch(DefaultInstructions,/教材导航 math/);
 assert.equal(reading_instructions("原文保持"),"原文保持");
});

test("typed dependencies span only pages read this turn and keep a formula with its owner",()=>{
 const U=question([9,10,17,18,19]),Text=protocol(Network);
 const graph=math_navigation(Text,U,U.Sources!);
 assert.equal(math_navigation(Passage,U,U.Sources!).Edges.length,0);
 assert.deepEqual(graph.Edges.map(E=>E.Kind),["condition","basis","application"]);
 assert.deepEqual(graph.Links.get("定理 3.4")?.Span?.map(R=>R.Page),[17,18,19]);
 assert.equal(graph.Links.get("式 3.6")?.Owner,"定理 3.4");
 const V=question([9,10,17,19]);
 assert.equal(math_navigation(Text,V,V.Sources!).Edges.length,0);
 const Conflict=math_navigation(protocol(Network,D.replace("17","9")+"。"+Passage),U,U.Sources!);
 assert.equal(Conflict.Edges.length,0);
 assert.equal(math_navigation(protocol(Network,D.replace("17","47")+"。"+Passage),U,U.Sources!).Edges.length,0);
 assert.equal(math_navigation(protocol(Network,Passage.replace("引理 2.1","正定性")+"\n~~~text\n引理 2.1\n~~~"),U,U.Sources!).Edges.length,2);
 assert.equal(math_navigation(protocol(Network,Passage.replace("式 (3.6)","$$a=b\\tag{3.6}$$")),U,U.Sources!).Edges.length,3);
 assert.equal(math_navigation(protocol(Network,Passage.replace("引理 2.1","正定性")),U,U.Sources!).Edges.length,2);
 const Older=message_index(U,{...Reply,Text:"定理 3.4（最佳逼近）（PDF 第 17 页）。"},Identity);
 assert.deepEqual(Older.Locations?.[0].Concept?.aliases,["最佳逼近"]);
 assert.deepEqual(message_index(U,{...Reply,Text,CompletionStatus:"interrupted"},Identity),{});
});

test("broken endpoints, cycles, injected actions and truncated math never become navigation",()=>{
 const {nodes,edges}=Network;
 for(const Bad of [
  {nodes,edges:[{...edges[0],from:"missing"}]}, {nodes,edges:[{...edges[0],kind:"run"}]},
  {nodes,edges:[...edges,{from:"step",to:"inner",kind:"step"}]},
  {nodes,edges,write:"bad"}, {nodes:[{...nodes[0],path:"other.pdf"}],edges:[]},
  {nodes:[{...nodes[0],terms:["<script>alert(1)</script>"]}],edges:[]},
  {nodes:[nodes[0],nodes[0]],edges:[]},{nodes:[{...nodes[0],through:1}],edges:[]},
  {nodes:[nodes[0],{...nodes[3],owner:"inner"}],edges:[]}
 ]) { assert.equal(interactive_output(protocol(Bad),true).Status,"invalid"); }
 assert.equal(interactive_output(protocol(Network).slice(0,-3),true).Status,"invalid");
 assert.equal(interactive_output(protocol(Network),false).Status,"pending");
});

test("an exercise caption in a genuine dependency map does not invalidate the numbered sources or enter the book",()=>{
 const Text=protocol({nodes:[...Network.nodes,{id:"caption",label:"继续想一想",page:19,terms:["不应保存"]}],
  edges:[...Network.edges,{from:"best",to:"caption",kind:"step"}]},Passage+"本页还有「继续想一想」。");
 const U=question([9,10,17,18,19]), output=interactive_output(Text,true);
 assert.equal(output.Status,"ready");
 const Data=message_index(U,{...Reply,Text},Identity);
 assert.equal(Data.Links?.length,3);assert.equal(Data.Locations?.length,4);
 assert.doesNotMatch(JSON.stringify(Data),/不应保存|继续想一想/);
});

test("postfixed section numbers identify the same Roman theorem without borrowing an adjacent number or another book",()=>{
 const U=question([4,9,10]);
 const map={nodes:[{id:"sum",label:"§5 Theorem I",page:4},{id:"product",label:"Theorem II, §5",page:9,through:10}],
  edges:[{from:"sum",to:"product",kind:"basis"}]};
 const Text="**Theorem II, §5**（[[教材/投影.pdf#page=9|PDF 第 9–10 页]]）要用 **Theorem I, §5**（PDF 第 4 页）。";
 const Reader=(V:string)=>math_navigation(protocol(map,V),U,U.Sources!);
 const Valid=Reader(Text);
 assert.equal(Valid.Edges.length,1);
 assert.equal(Valid.Links.get("§5 Theorem II")?.Span?.length,2);
 assert.equal(Valid.Links.get("§5 Theorem I")?.Ref.Page,4);
 assert.ok(!Reader(Text.replace("Theorem I, §5","Theorem I, §50")).Links.has("§5 Theorem I"));
 assert.ok(!Reader(Text.replace("Theorem I, §5","Theorem III, §5")).Links.has("§5 Theorem I"));
 assert.ok(!Reader(Text.replace("第 4 页","第 9 页")).Links.has("§5 Theorem I"));
 assert.ok(!Reader(Text.replace("投影.pdf","别的.pdf")).Links.has("§5 Theorem II"));
 const Info=message_index(U,{...Reply,Text:protocol(map,Text)},Identity);
 const List=Info.Locations!;
 assert.deepEqual(find_concepts(List,"Theorem I, §5").map(H=>H.Item.Page),[4]);
 assert.deepEqual(find_concepts(List,"Theorem II，§ 5").map(H=>H.Item.Page),[9]);
 assert.deepEqual(find_concepts(List,"Theorem II, §6"),[]);
});

test("a bare formula or subheading needs a visible page-specific citation in addition to the model label",async()=>{
 const U=question([4,9,10,17]);
 const map={nodes:[{id:"s",label:"§113",page:4},{id:"eq",label:"(6)",page:9},
  {id:"r",label:"§5 Theorem II, Remark",page:10},{id:"c",label:"§5 Theorem I, Corollary",page:17}],
  edges:[{from:"s",to:"eq",kind:"condition"},{from:"r",to:"eq",kind:"basis"}]};
 const prose="§113 开头（PDF 第 4 页）规定了条件。按 [[教材/投影.pdf#page=9|PDF 第 9 页]] 的 (6) 展开。\n"+
  "§5 Theorem II 下的 Remark（PDF 第 10 页）。§5 Theorem I 有限项情形见其推论（PDF 第 17 页）。";
 const index=(P:string)=>message_index(U,{...Reply,Text:protocol(map,P)},Identity);
 const Info=index(prose);
 assert.deepEqual(Info.Locations?.map(L=>L.Label),["§113","式 6","§5 Theorem II, Remark","§5 Theorem I, Corollary"]);
 const Hide=index(prose.replace("§113","§1134").replace("投影.pdf","外书.pdf").replace("Theorem II 下","Theorem III 下"));
 assert.deepEqual(Hide.Locations?.map(L=>L.Label),["§5 Theorem I, Corollary"]);
 const Extra=index(prose+"\nPDF 第 17 页的 (6) 是另一个式子。");
 assert.ok(!Extra.Locations?.some(L=>L.Label==="式 6"));
 const Factory=new IDBFactory(),DB=new BookStore(Factory);
 const Saved=await DB.merge(await DB.read(Identity),Info);
 const Legacy=stored_book(Saved.Data);
 assert.deepEqual(Legacy.Locations.map(L=>L.Label),["式 6"]);assert.equal(Legacy.PrintedHeadings,undefined);
 assert.equal(Legacy.Links.length,0);DB.close();
 const Reopened=new BookStore(Factory),Data=(await Reopened.read(Identity)).Data;
 assert.equal(Data.Links.length,2);assert.equal(book_hints(Data,5,"§113").entries[0].page,4);
 Reopened.close();
});

test("an absolute value in a symbol cannot invalidate a separate application or introduce a link",()=>{
 const U=question([4,9]);
 const nodes=[{id:"t",label:"定义 1.3",page:4,requires:["0≤k<1"]},
  {id:"v",label:"引理 2.1",page:9,symbols:[{symbol:"|1−30η|",meaning:"距离倍率"}]}];
 const edges=[{from:"t",to:"v",kind:"application",checks:[{condition:"0≤k<1",status:"met",by:"v",fact:"k=|1−30/15|"}]}];
 const render=()=>protocol({nodes,edges},A+"用于"+B+"。");
 const M=math_navigation(render(),U,U.Sources!);
 assert.equal(M.Applications[0].Rows[0].State,"conflict");
 assert.equal(M.Edges.length,0);
 const Data=message_index(U,{...Reply,Text:render()},Identity);
 assert.equal(find_concepts(Data.Locations!,"|1-30η|")[0].Item.Page,9);
 assert.equal(Data.Locations?.find(L=>L.Page===9)?.Concept?.symbols?.[0].symbol,"∣1−30η∣");
 for(const Bad of ["[[other|word]]","|javascript:run|","|x","|<a>|"]){
  nodes[1].symbols![0].symbol=Bad;
  assert.equal(interactive_output(render(),true).Status,"invalid");
 }
});

test("printed sections and Roman theorem numbers retain the actual labels without breaking older numeric indexes",async()=>{
 const U=question([4,9,10,17]);
 const map={nodes:[{id:"x",label:"§5 Theorem II",page:4,aliases:["乘积极限"]},
  {id:"y",label:"§6 Theorem II",page:9,through:10,aliases:["求导法则"]},
  {id:"z",label:"式 (3.6)",page:10,owner:"y"},{id:"u",label:"Remark",page:17}],
  edges:[{from:"x",to:"y",kind:"basis"},{from:"y",to:"z",kind:"step"}]};
 const Text=protocol(map,"利用 §5 Theorem II 的乘积极限，可以说明 §6 Theorem II 的求导法则，进而得到式 (3.6)。");
 const info=message_index(U,{...Reply,Text},Identity);
 assert.deepEqual(info.Locations?.map(L=>L.Label),["§5 Theorem II","§6 Theorem II","式 3.6"]);
 const Factory=new IDBFactory(),DB=new BookStore(Factory);
 const Saved=await DB.merge(await DB.read(Identity),info);
 assert.equal(Saved.Data.Links.length,2);
 const Legacy=stored_book(Saved.Data);
 assert.deepEqual(Legacy.Locations.map(L=>L.Label),["式 3.6"]);
 assert.equal(Legacy.Links.length,0);
 await DB.update(Saved,D=>{D.Links[0].Confirmed=true;});DB.close();
 const Reopened=new BookStore(Factory),Data=(await Reopened.read(Identity)).Data;
 assert.equal(book_hints(Data,5,"求导法则").entries[0].through,10);
 assert.equal(book_hints(Data,5,"§5 Theorem II").confirmed[0].use.name,"§6 Theorem II");
 assert.equal(book_hints(Data,5,"§6 Theorem II").entries.length,1);
 assert.equal(book_hints(Data,5,"§6 Theorem I").entries.length,0);
 assert.equal(book_hints(Data,5,"Theorem II").entries.length,2);
 Reopened.close();
});

test("a new session recalls aliases, notation, chapter and an actual page interval but receives no new source",async()=>{
 const Factory=new IDBFactory(),DB=new BookStore(Factory),U=question([9,10,17,18,19]);
 const B=new BookTurn(DB,Identity.Scope,Identity.Path,S=>assert.fail(S));
 const doc={...Identity,check(){},async text(){throw Error("unrequested read");},async image(){throw Error("unrequested image");}};
 await B.start(doc,()=>{});await B.complete(U,{...Reply,Text:protocol(Network)});DB.close();
 const Fresh=new BookStore(Factory),Lease=await Fresh.read(Identity);
 const Index=Lease.Data;
 assert.equal(Index.Links.length,3);
 assert.equal(Index.Links[0].Kind,"condition");
 assert.equal(Index.Links[0].Confirmed,undefined);
 assert.doesNotMatch(JSON.stringify(Index),/提供正定性|第二步|PRIVATE/);
 for(const Query of ["之前那个关于最佳逼近的结论","最优逼近","误差最小","T(f)","$T(f)$","最佳逼近系数"]){
  assert.equal(find_concepts(Index.Locations,Query)[0]?.Item.Page,17,Query);
 }
 for(const Q of ["t(f)","定理 3.40","正定性定理 99","完全无关"]) { assert.equal(find_concepts(Index.Locations,Q).length,0,Q); }
 const Lookup=new PdfLookup({Path:Identity.Path,Page:18},async()=>doc,undefined,new BookTurn(Fresh,Identity.Scope,Identity.Path,()=>{}));
 const data=async(arguments_:unknown)=>{
  const r=await Lookup.run(arguments_,false,()=>true);assert.equal(r.Refs.length,0);
  return JSON.parse((r.Result.contentItems[0] as {text:string}).text);
 };
 const H=await data({action:"index"});
 assert.equal(H.entries[0].through,19);assert.equal(H.entries[1].owner.name,"定理 3.4");
 assert.equal((await data({action:"locate",query:"之前那个关于最佳逼近的结论"})).locations[0].page,17);
 assert.equal((await data({action:"index",query:"T(f)"})).entries[0].matched,"T(f)：最佳逼近系数");
 await Fresh.update(Lease,D=>{const L=D.Locations[2];L.Curated=true;L.Concept={aliases:["正交逼近"]};});
 const M=await Fresh.merge(Lease,message_index(U,{...Reply,Text:protocol(Network)},Identity));
 assert.equal(find_concepts(M.Data.Locations,"正交逼近").length,1);
 assert.equal(find_concepts(M.Data.Locations,"误差最小").length,0);
 assert.equal((await Fresh.read({...Identity,Version:"8".repeat(64)})).Data.Locations.length,0);
 Lookup.close();Fresh.close();
});

test("3.5 bookmark titles, chapter-specific names and symbolic aliases remain distinct in a reopened book",async()=>{
 const Factory=new IDBFactory(),Old=new BookStore(Factory);
 const Base=await Old.read(Identity);
 await Old.update(Base,D=>{
  D.Chapters=[{Title:"第二章 投影",Page:4,Depth:0},{Title:"定理 1.1 最佳逼近",Page:7,Depth:1},
   {Title:"第三章 误差",Page:16,Depth:0},{Title:"定理 1.1（最佳逼近）",Page:23,Depth:1}];
  D.Locations=[{Label:"定理 1.1",Page:7,Via:"bookmark",Checked:true},{Label:"定理 1.1",Page:23,Via:"bookmark"}];
 });
 Old.close();
 const Fresh=new BookStore(Factory),B=await Fresh.read(Identity);
 const Hits=book_hints(B.Data,4,"最佳逼近").entries;
 assert.deepEqual(Hits.map(H=>[H.page,H.chapter_hint]),[[7,"第二章 投影"],[23,"第三章 误差"]]);
 assert.ok(B.Data.Locations[0].Checked);
 const Terms=await Fresh.update(B,D=>{
  D.Locations[0].Concept={symbols:[{symbol:"\\Phi",meaning:"投影算子"}]};
  D.Locations[1].Concept={symbols:[{symbol:"φ",meaning:"误差函数"}]};
 });
 assert.deepEqual(find_concepts(Terms.Data.Locations,"Φ").map(H=>H.Item.Page),[7]);
 assert.deepEqual(find_concepts(Terms.Data.Locations,"$\\phi$").map(H=>H.Item.Page),[23]);
 Fresh.close();
});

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

test("equivalent proof sentences keep both premises without turning a proof heading into a separate use",()=>{
 const U=question(), intro=B+"。"+C+"。"+D+"。\n";
 const read=(sentence:string)=>message_index(U,{...Reply,Text:intro+sentence},Identity).Links?.map(E=>E.From+"→"+E.To);
 for(const sentence of [
  "由引理 2.1 和引理 2.2 推出定理 3.4。","定理 3.4 的证明用到了引理 2.1 和引理 2.2。",
  "证明定理 3.4 时，用到了引理 2.1 和引理 2.2。","结合引理 2.1 与引理 2.2 即得定理 3.4。",
  "定理 3.4 是引理 2.1 和引理 2.2 的直接推论。","引理 2.1 和引理 2.2 共同推出定理 3.4。"
 ]) { assert.deepEqual(read(sentence),["引理 2.1@9→定理 3.4@17","引理 2.2@10→定理 3.4@17"],sentence); }
 for(const t of ["证明定理 3.4 时，不用引理 2.1。","定理 3.4 不是引理 2.1 的推论。","证明定理 3.4 时，可以用引理 2.1 吗？"])
 { assert.deepEqual(read(t),[]); }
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
