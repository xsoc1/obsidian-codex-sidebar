import { test } from "node:test";
import assert from "node:assert/strict";
import { PdfLookup, PdfReadPolicy, PdfReadTool, pdf_focus } from "../src/pdf/lookup";
import { record_read, reading_summary } from "../src/reading-log";
import { returned_pages } from "../src/interactive/pdf-reading";
import { position_snapshot } from "../src/reading-position";
import { validate_source_reference, source_label } from "../src/sources";
import type { ChatMessage } from "../src/history";

const active=()=>true;
const focus={Path:"示例.pdf",Page:20,Version:"b".repeat(64)};
function setup(content:(page:number)=>string){
 const opened:string[]=[], pages:number[]=[];
 const lookup=new PdfLookup(focus,async path=>{
  opened.push(path);
  return {Version:focus.Version,Pages:90,check(){},async text(n){pages.push(n);return content(n);},async image(n){return "scan"+n;}};
 });
 return {lookup,opened,pages,call:(args:unknown,vision=true)=>lookup.run(args,vision,active)};
}
function data(read:Awaited<ReturnType<PdfLookup["run"]>>){
 const first=read.Result.contentItems[0];
 assert.equal(first.type,"inputText");return JSON.parse(first.text);
}

test("PDF reads bind position, captured page or a single versioned quotation; never an arbitrary file",()=>{
 const position=position_snapshot(focus.Path,"阅读",{Page:20});
 const get=(message:unknown)=>pdf_focus(message as ChatMessage);
 assert.equal(get({Context:position})?.Page,20);
 assert.equal(get({Context:{...position,Path:"a.md"}}),null);
 assert.equal(get({Context:{...position,Mapping:"PDF文本层"}}),null);
 assert.throws(()=>get({Context:{...position,Path:"../a.pdf"}}));
 const image={Number:20,TextLayer:false,Image:{Id:"a".repeat(64),Width:340,Height:500,Bytes:5000}};
 const source={...position,ReadingPage:undefined,Mapping:"PDF页图",Version:focus.Version,Pdf:{schemaVersion:1,ReadOnly:true,PageCount:30,Pages:[image]}};
 assert.deepEqual(get({Context:source}),focus);
 const ref={...focus,Kind:"pdf",PathExact:true,VersionKind:"pdf-bytes"};
 assert.equal(get({Quote:{SourceReferences:[ref]}})?.Path,focus.Path);
 assert.equal(get({Quote:{SourceReferences:[ref,{...ref,Path:"x.pdf"}]}}),null);
});

test("literal equation search finds the preceding actual page, not a similar number; empty pages are not read evidence",async()=>{
 const f=setup(n=>n===20?"由 (4.16) 可知":n===19?"原式 v_t+3v_x=2 （４ . １６）":n===18?"":"(14.16) (4.161)");
 const result=await f.call({action:"search",query:"4.16"});
 assert.deepEqual(data(result).excerpts.map((p:any)=>p.page),[20,19]);
 assert.deepEqual(data(result).empty_text_pages,[18]);
 assert.deepEqual(f.pages.slice(0,3),[20,19,21]);assert.equal(f.pages.length,32);
 assert.equal(Math.min(...f.pages),4);assert.equal(Math.max(...f.pages),35);
 assert.equal(data(result).next_offset,32);
 const page=await f.call({action:"read",page:19});
 assert.match(data(page).excerpts[0].text,/3v_x/);
 assert.match(source_label(validate_source_reference(page.Refs[0])),/PDF 第 19 页.*实际补读/);
 assert.deepEqual(f.opened,[focus.Path]);assert.equal(f.pages.length,32);
 assert.deepEqual((await f.call({action:"read",page:18})).Refs,[]);
});

test("two manual attachments do not consume autonomous reads; concurrent requests stay ordered and require vision",async()=>{
 const position=position_snapshot(focus.Path,"阅读",{Page:20});
 const Pages=[20,21].map(Number=>({Number,TextLayer:false,Image:{Id:(Number===20?"a":"b").repeat(64),Width:340,Height:500,Bytes:5000}}));
 const source={...position,ReadingPage:undefined,Mapping:"PDF页图",Version:focus.Version,Pdf:{schemaVersion:1,ReadOnly:true,PageCount:30,Pages}};
 const user={Role:"user",Context:source} as ChatMessage;
 const rendered:number[]=[];
 const lookup=new PdfLookup(pdf_focus(user)!,async()=>({
  Version:focus.Version,Pages:30,check(){},async text(){return "";},
  async image(page){rendered.push(page);return "scan"+page;}
 }));
 const call=(page:number,vision=true)=>lookup.run({action:"image",page},vision,active);
 await assert.rejects(call(19,false),/不支持/);
 assert.deepEqual(rendered,[]);
 const requests=[19,1,30,6], results=await Promise.all(requests.map(p=>call(p)));
 assert.deepEqual(rendered,requests);
 for(const [i,r] of results.entries()){
  assert.deepEqual(r.Result.contentItems[1],{type:"inputImage",imageUrl:"scan"+requests[i]});
  assert.equal(r.Refs[0].ImageKind,"page");assert.equal(r.Refs[0].Page,requests[i]);
  assert.doesNotMatch(JSON.stringify(r.Refs),/scan/);
  assert.equal(data(r).images_remaining,undefined);assert.equal(data(r).image_supported,true);
  assert.deepEqual(data(r).page_window,[1,30]);
 }
 assert.doesNotMatch(PdfReadPolicy+PdfReadTool.description,/最多两张|at most two images|前后各|±12/i);
 assert.match(PdfReadPolicy,/任意实际页/);
 await assert.rejects(call(31),/超出/);
 assert.throws(()=>pdf_focus({...user,Context:{...user.Context!,Pdf:{...user.Context!.Pdf!,Pages:[...Pages,Pages[0]]}}}),/快照/);
});

test("text probes and retries cannot strand unread scans even at opposite ends of the book",async()=>{
 const f=setup(()=>"");
 const user:ChatMessage={Id:"scan",Role:"user",Text:"怎么算的？",Sources:[],Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
 const read=async(args:unknown)=>{
  const r=await f.call(args);
  record_read(user,r.Entry,r.Version);user.Sources!.push(...r.Refs);
  return r;
 };
 for(let i=0;i<10;i++)await read({action:"search",query:"4.16"});
 await assert.rejects(f.call({action:"search",query:"4.16"}),/上限/);
 for(let page=8;page<=32;page++){
  assert.match(data(await read({action:"read",page})).next_if_needed,new RegExp("page:"+page+"\\b"));
  const r=await read({action:"image",page});
  assert.equal(r.Entry.Page,page);assert.equal(r.Result.contentItems.length,2);
 }
 await assert.rejects(f.call({action:"image",page:32}),/上限/);
 await assert.rejects(f.call({action:"image",page:91}),/超出/);
 assert.equal(user.Reading!.Omitted,undefined);
 assert.equal(user.Sources!.length,25);
 assert.doesNotMatch(JSON.stringify(user),/scan\d+|data:image/);
 const restored=JSON.parse(JSON.stringify(user));
 assert.deepEqual([...returned_pages(restored,restored.Sources).keys()],Array.from({length:25},(_,i)=>i+8));
 assert.match(reading_summary(restored.Reading,true),/25 页/);
 for(const page of [1,90,3,80,70,49]){
  assert.equal((await read({action:"image",page})).Entry.Page,page);
 }
 assert.equal(user.Reading!.Entries.length,64);assert.equal(user.Reading!.Omitted,2);
 assert.equal(user.Sources!.length,31);
 assert.equal((await read({action:"read",page:90})).Entry.Outcome,"empty");
});

test("image rendering retries are bounded; an in-flight version change cannot yield another page",async()=>{
 const rendered:number[]=[];let changed=false;
 const l=new PdfLookup(focus,async()=>({
  Version:focus.Version,Pages:30,check(){if(changed)throw Error("原 PDF 已变化");},async text(){return "";},
  async image(page){
   rendered.push(page);
   if(page===21)throw Error("render failed");
   if(page===18)changed=true;
   return "scan"+page;
  }
 }));
 const image=(page:number)=>l.run({action:"image",page},true,active);
 for(let i=0;i<11;i++)await assert.rejects(image(21),/render failed/);
 await assert.rejects(image(21),/上限/);
 assert.equal((await image(20)).Entry.Page,20);
 assert.equal((await image(19)).Entry.Page,19);
 await assert.rejects(image(18),/已变化/);
 await assert.rejects(image(17),/已变化/);
 assert.equal(rendered.length,14);assert.deepEqual(rendered.slice(-3),[20,19,18]);
});

test("closing during image rendering discards the result and cancels queued pages",async()=>{
 const rendered:number[]=[];
 const l=new PdfLookup(focus,async()=>({
  Version:focus.Version,Pages:30,check(){},async text(){return "";},
  async image(page){rendered.push(page);if(page===18)l.close();return "private image";}
 }));
 const results=await Promise.allSettled([20,19,18,17].map(page=>l.run({action:"image",page},true,active)));
 assert.deepEqual(rendered,[20,19,18]);
 assert.deepEqual(results.map(r=>r.status),["fulfilled","fulfilled","rejected","rejected"]);
});

test("lookup forbids path arguments, invalid indices, stale data, late completions and over-budget requests",async()=>{
 const f=setup(()=>"字".repeat(36000));
 for(const args of [{action:"read",path:"other.pdf"},{action:"read",page:0},{action:"read",page:1.2},{action:"read",offset:-1},
  {action:"search",query:" "},{action:"write"},{action:"outline",page:1},{action:"outline",query:99},{action:"outline",path:"another.pdf"},
  {action:"search",query:"q",path:"x.pdf"},{action:"image",page:3,offset:1}])
  await assert.rejects(f.call(args));
 assert.deepEqual(f.opened,[]);
 await assert.rejects(f.call({action:"search",query:"x",page:91}),/超出/);
 await assert.rejects(f.call({action:"search",query:"x",offset:90}),/超出/);
 assert.deepEqual(f.pages,[]);
 for(let i=0;i<4;i++){
  const result=await f.call({action:"read",offset:i*8000});
  assert.equal(data(result).excerpts[0].next_offset,(i+1)*8000);assert.equal(result.Refs[0].Truncated,true);
 }
 await assert.rejects(f.call({action:"read",offset:32000}),/预算/);
 assert.equal((await f.call({action:"image",page:19})).Entry.Page,19);
 const g=setup(()=>"a");
 for(let i=0;i<11;i++)await g.call({action:"read"});
 await assert.rejects(g.call({action:"read"}),/上限/);
 assert.equal((await g.call({action:"image"})).Entry.Outcome,"returned");
 const stale=new PdfLookup(focus,async()=>({Pages:30,Version:"changed",check(){},async text(){throw Error("leaked");},async image(){return "";}}));
 await assert.rejects(stale.run({action:"read"},true,active),/版本/);
 const late=setup(()=>{late.lookup.close();return "sensitive";});
 await assert.rejects(late.call({action:"read"}),/取消/);
});

test("a text search can jump directly to another chapter; four hits resume without gaps or rereading pages",async()=>{
 const f=setup(n=>n>=85?"定义 2.1":"普通段落");
 const request={action:"search",page:90,query:"2.1"};
 const first=await f.call(request);
 assert.deepEqual(first.Entry.Hits,[90,89,88,87]);
 assert.deepEqual(f.pages,first.Entry.Hits);assert.equal(data(first).next_offset,4);
 const second=await f.call({...request,offset:4});
 assert.deepEqual(second.Entry.Hits,[86,85]);
 assert.deepEqual(data(second).scanned.slice(0,3),[86,85,84]);
 assert.equal(data(second).next_offset,36);
 assert.deepEqual(f.pages,Array.from({length:36},(_,i)=>90-i));
 assert.equal((await f.call({action:"read",page:90})).Entry.Page,90);
 assert.equal(f.pages.length,37,"text cache does not retain the entire book");
});

test("long search cursors cover both sides once; even the last supported page is independently readable",async()=>{
 const pages:number[]=[];
 const lookup=new PdfLookup({...focus,Page:501},async()=>({
  Version:focus.Version,Pages:10000,check(){},
  async text(n){pages.push(n);return n===1?"定理 1.2":"无";},async image(n){return "img"+n;}
 }));
 const call=(a:object)=>lookup.run(a,true,active);
 const image=await call({action:"image",page:10000});
 assert.equal(image.Refs[0].Page,10000);assert.deepEqual(pages,[]);
 assert.equal((await call({action:"read",page:1})).Refs[0].Page,1);
 await assert.rejects(call({action:"read",page:10001}),/超出/);
 pages.length=0;
 let offset=0,found=false;
 while(offset<1100){
  const result=await call({action:"search",query:"定理 1.2",offset});
  const batch=data(result);
  assert.equal(batch.next_offset,offset+32);
  assert.equal(batch.scanned.length,32);
  if(result.Refs.length){
   assert.equal(found,false);assert.equal(result.Refs[0].Page,1);
   found=true;
  }
  offset=batch.next_offset;
 }
 assert.equal(found,true);
 assert.deepEqual(pages.slice(0,5),[501,500,502,499,503]);
 assert.deepEqual(pages.slice(999,1002),[1,1001,1002]);
 assert.equal(new Set(pages).size,offset);
 assert.equal((await call({action:"image",page:1})).Refs[0].Page,1);
});

test("a partial batch is not a negative result for the book; a scan without bookmarks suggests the printed contents",async()=>{
 const f=setup(()=>"");
 const q={action:"search",query:"2.4"};
 const r=await f.call(q);
 assert.equal(r.Entry.More,true);assert.equal(r.Entry.Outcome,"miss");
 assert.equal(data(r).scanned.length,32);
 assert.equal((await f.call({...q,offset:32})).Entry.More,true);
 const last=await f.call({...q,offset:64});
 assert.equal(last.Entry.More,false);assert.equal(data(last).next_offset,undefined);
 assert.equal(f.pages.length,90);assert.equal(new Set(f.pages).size,90);
 const outline=await f.call({action:"outline"});
 assert.equal(data(outline).has_bookmarks,false);assert.match(data(outline).next_if_needed,/卷首目录/);
 assert.deepEqual(outline.Refs,[]);assert.equal(outline.Entry.Outline,true);
});
