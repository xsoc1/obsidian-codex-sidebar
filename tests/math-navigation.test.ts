import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage } from "../src/history";
import { PdfLookup } from "../src/pdf/lookup";
import { pdf_outline } from "../src/pdf/outline";
import { earlier_citations, pdf_citations } from "../src/interactive/math-references";
import { math_label, math_chain, heading_label, declarations } from "../src/interactive/math-labels";
import { math_navigation } from "../src/interactive/math-navigation";
import { ReadEvidence } from "../src/interactive/read-evidence";
import { entry_text, record_read } from "../src/reading-log";
import { returned_pages } from "../src/interactive/pdf-reading";
import { answer_sources, locate_source, source_reference, tool_read_reference } from "../src/sources";
import { version_of } from "../src/edit/document";
import { position_snapshot } from "../src/reading-position";

const Version="b".repeat(64), Path="教材/讲义.pdf";
const Text="依据：定义 1.2（PDF 第 6 页） → 定理 2.4（PDF 第 20 页） → 式 (7.1)（PDF 第 74 页）";
const Answer:ChatMessage={Id:"a",TurnId:"turn",Role:"assistant",Text,CompletionStatus:"completed"};
function user():ChatMessage {
 return {Id:"u",Role:"user",TurnId:"turn",Context:position_snapshot(Path,"阅读",{Page:74}),
  Text:"这一步为什么？",Sources:[],Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
}
function sample(){
 const u=user();
 for(const Page of [74,20,6]){
  record_read(u,{Kind:"pdf-image",Outcome:"returned",Page},Version);
  u.Sources!.push({Id:"p"+Page,Kind:"pdf",Path,Page,Version,VersionKind:"pdf-bytes",PathExact:true,
   Purpose:"read",Host:"desktop-read",Mapping:"PDF页图",ImageKind:"page",Truncated:false,CapturedAt:"now"});
 }
 return u;
}

test("mathematical numbering respects the object kind, proof ownership and full numbers",()=>{
 for(const [s,label] of [["定义 １．２","定义 1.2"],["Eq. (4.16)","式 4.16"],["Theorem 4.16","定理 4.16"],["定理 4.16 的证明","定理 4.16的证明"],["开映射定理","开映射定理"]]){
  assert.equal(math_label(s),label);
 }
 assert.equal(heading_label("> [!theorem] **定理 2.41** 证明"),"定理 2.41");
 assert.equal(heading_label("$$u=0 \\tag{2.4}$$"),"式 2.4");
 assert.equal(heading_label("由定理 2.4 可知"),undefined);
 assert.equal(math_label("式 (4.16) → 定义 1.1"),undefined);
 assert.deepEqual(math_chain(Text),["定义 1.2","定理 2.4","式 7.1"]);
 assert.equal(math_chain("依据：定理 2.4 → 定理 2.4"),undefined);
 assert.equal(math_chain("按时间顺序：定理 2.4 → 定义 1.2"),undefined);
 const decl=declarations("~~~\n定义 1.2 假\n~~~\n# 定义 1.2 真\n\n原条件\n\n## 引理 2",new Set(["定义 1.2"]));
 assert.equal(decl.length,1);assert.match(decl[0].Quote,/真/);assert.doesNotMatch(decl[0].Quote,/引理/);
 const crlf="## 定义 1.5\r\n \r\n原定义。";
 assert.equal(declarations(crlf+"\r\n\r\n下一段。",new Set(["定义 1.5"]))[0].Quote,crlf);
});

test("PDF trail uses explicit dependencies and returned pages, never tool order, outline-only pages or mismatched labels",()=>{
 const u=sample(), refs=u.Sources!;
 const nav=math_navigation(Text,u,refs);
 assert.deepEqual(nav.Chains.map(C=>C.map(I=>I.Ref.Page)),[[6,20,74]]);
 assert.equal(math_navigation(Text.replace("依据：",""),u,refs).Chains.length,0);
 assert.equal(math_navigation(Text.replace("第 20 页","第 90 页"),u,refs).Chains.length,0);
 assert.equal(math_navigation(Text+"\n定理 2.4（PDF 第 74 页）",u,refs).Links.has("定理 2.4"),false);
 assert.equal(math_navigation("~~~\n"+Text+"\n~~~",u,refs).Links.size,0);
 assert.equal(math_navigation(Text,u,[...refs,{...refs[0],Version:"c".repeat(64)}]).Links.size,0);
 const pages=returned_pages(u,refs);
 const wiki="[[教材/讲义.pdf#page=20|PDF 第 20 页定理 2.4]] 及 [[教材/讲义.pdf#page=6|定义 1.2（PDF 第 6 页）]]";
 assert.deepEqual(pdf_citations(wiki,pages).map(I=>I.Label),["定理 2.4","定义 1.2"]);
 const trail="依据：[[教材/讲义.pdf#page=6|定义 1.2]] → [[教材/讲义.pdf#page=20|定理 2.4]]";
 assert.deepEqual(math_navigation(trail,u,refs).Chains.map(C=>C.map(I=>I.Ref.Page)),[[6,20]]);
 assert.equal(math_navigation(trail.replace("教材/","其他/"),u,refs).Chains.length,0);
 assert.deepEqual(pdf_citations("[[别的.pdf#page=6|定义 1.2]] [[教材/讲义.pdf#page=20|PDF 第 6 页定义 1.2]]",pages),[]);
 u.Reading!.Entries[1]={Kind:"pdf-search",Outcome:"returned",Locator:true,Hits:[20]};
 assert.equal(math_navigation(Text,u,refs).Chains.length,0);
 assert.equal(returned_pages(u,refs).has(20),false);
});

test("theorem and proof grouped on one line need independent matching page receipts and links",()=>{
 const u=sample();
 record_read(u,{Kind:"pdf-image",Outcome:"returned",Page:21},Version);
 u.Sources!.push({...u.Sources![0],Id:"proof",Page:21});
 const body="由**定理 2.4**（[[教材/讲义.pdf#page=20|PDF 第 20 页]]）可知。\n根据定理 2.4 的证明（[[教材/讲义.pdf#page=21|PDF 第 21 页]]）。\n";
 const grouped=Text.replace("定理 2.4（PDF 第 20 页）","定理 2.4 及其证明（PDF 第 20、21 页）");
 const pages=(s:string)=>math_navigation(s,u,u.Sources!).Chains.map(C=>C.map(I=>I.Ref.Page));
 assert.deepEqual(pages(body+grouped),[[6,20,21,74]]);
 assert.deepEqual(pages(grouped),[]);
 assert.deepEqual(pages(body+grouped.replace("20、21","20、22")),[]);
 assert.deepEqual(pages(body.replace("#page=21","#page=20")+grouped),[]);
 assert.deepEqual(pages(body.replace("教材/","别处/")+grouped),[]);
 assert.deepEqual(pages(body+grouped.replace("20、21","20–21")),[]);
});

test("lookup reuses only same-version completed citations and unambiguously numbered bookmark and text hints; no false reads",async()=>{
 const old=sample(), prior=[old,Answer];
 assert.deepEqual([...earlier_citations(prior,Path,Version).get("定理 2.4")!],[20]);
 assert.equal(earlier_citations(prior,"目录/讲义.pdf",Version).size,0);
 assert.equal(earlier_citations(prior,Path,"e".repeat(64)).size,0);
 assert.equal(earlier_citations([old,{...Answer,CompletionStatus:"interrupted"}],Path,Version).size,0);
 assert.equal(earlier_citations([old,{...Answer,Phase:"commentary"}],Path,Version).size,0);
 let reads=0, lookups=0, loaded=0;
 const d=new PdfLookup({Page:74,Path},async()=>({
  Version,Pages:120,check(){},async text(n){reads++;return n===90?"Theorem 2.4 另一章":"由定理 2.4 可知";},
  async image(){throw Error("not requested");},
  outline:pdf_outline({numPages:120,async getOutline(){loaded++;return [
   {title:"Theorem 2.41",dest:[0]},{title:"定理 2.4 连续性",dest:[19]},{title:"定义 2.4",dest:[2]},
   {title:"定理 2.4 的证明",dest:[32]},{title:"方程 (4.16)",dest:[99]}];},
   async getDestination(){throw Error("no");},async getPageIndex(){throw Error("no");}})
 }),v=>{lookups++;return earlier_citations(prior,Path,v);});
 const call=(a:object)=>d.run(a,false,()=>true);
 const data=(r:any)=>JSON.parse(r.Result.contentItems[0].text);
 await call({action:"read",page:90});await call({action:"read"});
 assert.equal(lookups,0);assert.equal(loaded,0);
 const r=await call({action:"locate",query:"定理 2.4"});
 assert.deepEqual(data(r).locations,[{page:20,via:["书签","同版旧回答引用"]},{page:90,via:["本轮文字层"]}]);
 assert.deepEqual(r.Refs,[]);assert.equal(r.Entry.Locator,true);assert.match(entry_text(r.Entry,[]),/仅定位/);
 assert.doesNotMatch(JSON.stringify(r.Entry),/定理|讲义/);
 assert.deepEqual(data(await call({action:"locate",query:"定理 2.4 的证明"})).locations,[{page:33,via:["书签"]}]);
 assert.deepEqual(data(await call({action:"locate",query:"式 (4.16)"})).locations,[{page:100,via:["书签"]}]);
 assert.equal((await call({action:"locate",query:"定义 4.16"})).Entry.Outcome,"miss");
 assert.equal(lookups,1);assert.equal(reads,2);assert.equal(loaded,1);
 await assert.rejects(call({action:"locate",query:"定理 2.4",path:"bad.pdf"}),/参数/);
 await assert.rejects(call({action:"locate",query:""}),/关键词/);
 await assert.rejects(call({action:"locate",query:"../bad.pdf"}),/名称/);
});

test("Markdown captures resolve exact lines across definition, theorem, proof and tagged formula; duplicates stay unlinked",async()=>{
 const u=user();
 const text="# 定义 1.2\n若 $x>0$，称之为正。\n\n# 定理 2.4\n平方非负。\n\n## 定理 2.4 的证明\n有\n$$a^2=a\\cdot a\\tag{2.5}$$";
 u.Context={...u.Context!,Path:"原稿.md",ReadingPage:undefined,Text:text,Mapping:"源块",LineStart:30,LineEnd:37,Version:await version_of(text)};
 const answer="依据：定义 1.2 → 定理 2.4 → 定理 2.4 的证明 → 式 (2.5)";
 const rows=math_navigation(answer,u,source_reference(u.Context));
 assert.deepEqual(rows.Chains.map(C=>C.map(I=>I.Ref.LineStart)),[[30,33,36,38]]);
 u.Context.Text+="\n\n# 定义 1.2\n不同章节";
 assert.equal(math_navigation(answer,u,source_reference(u.Context)).Chains.length,0);
});

test("CLI declarations past the prefix survive persistence, require this turn's read evidence and reject a changed note",async()=>{
 const u=user(), text="前文".repeat(400)+"\n\n## 定义 1.2\n原文定义。\n\n## 定理 2.4\n原文推导。";
 const path="原稿.md";u.Context=position_snapshot(path,"阅读",{Line:4});
 const reply={success:true,contentItems:[{type:"inputText",text:JSON.stringify({text,offset:0,total_chars:text.length,version:await version_of(text),truncated:false})}]};
 const ref=tool_read_reference({command:"read",params:{path}},reply,"desktop-read")!;
 u.Sources=[ref];record_read(u,{Kind:"note",Outcome:"returned",Ref:ref.Id});
 const evidence=new ReadEvidence();evidence.remember("thread","turn",ref,reply);
 const answer="依据：定义 1.2 → 定理 2.4";
 const a={...Answer,Text:answer,Sources:evidence.quotes("thread","turn",answer)};
 const refs=JSON.parse(JSON.stringify(answer_sources([u,a],a)));
 const chain=math_navigation(answer,u,refs).Chains[0];
 assert.deepEqual(chain.map(I=>I.Label),["定义 1.2","定理 2.4"]);
 assert.ok(chain[0].Ref.Range!.From>512);
 const app=(value:string)=>({vault:{getFileByPath:()=>({extension:"md"}),cachedRead:async()=>value}} as any);
 assert.equal((await locate_source(app(text),chain[1].Ref)).Line,5);
 assert.notEqual((await locate_source(app(text+"变动"),chain[1].Ref)).Status,"exact");
 u.Reading!.Entries=[];
 assert.equal(math_navigation(answer,u,refs).Links.size,0);
});
