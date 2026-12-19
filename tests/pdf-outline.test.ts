import { test } from "node:test";
import assert from "node:assert/strict";
import { PdfLookup } from "../src/pdf/lookup";
import { pdf_outline } from "../src/pdf/outline";
import { entry_text, reading_summary, record_read } from "../src/reading-log";
import { returned_pages } from "../src/interactive/pdf-reading";
import type { ChatMessage } from "../src/history";

const version="7".repeat(64);
function fixture(doc:Parameters<typeof pdf_outline>[0], check=()=>{}){
 const pages:number[]=[];
 const reader=new PdfLookup({Path:"课本.pdf",Version:version,Page:74},async()=>({
  Version:version,Pages:doc.numPages,check,outline:pdf_outline(doc),
  async text(n){pages.push(n);return "原文";},async image(n){pages.push(n);return "scan"+n;}
 }));
 return {reader,pages,call:(args:object)=>reader.run(args,true,()=>true)};
}
function data(read:Awaited<ReturnType<PdfLookup["run"]>>){
 const first=read.Result.contentItems[0];
 assert.equal(first.type,"inputText");return JSON.parse(first.text);
}
test("internal bookmarks resolve to actual pages without reading a page, following a URL or creating a citation",async()=>{
 let opened=0;
 const ref={num:71,gen:0};
 const {call,pages}=fixture({
  numPages:96,
  async getOutline(){
   opened++;
   return [
    {title:"第一章",dest:[3],items:[{title:" 定义\n１．２ ",dest:"def"}]},
    {title:"外部页面",url:"https://invalid.example/",dest:"external"},
    {title:"附件",attachment:{content:"private"}},
    {title:"运行操作",action:"GoBack"},{title:"第二章",items:[{title:"定理 2.4",dest:[19]}]},
    {title:"不可解析",dest:"broken"},{title:"越界",dest:[96]},{title:"负数",dest:[-1]}
   ];
  },
  async getDestination(s){if(s==="broken")throw Error("private path");assert.equal(s,"def");return [ref];},
  async getPageIndex(r){assert.equal(r,ref);return 5;}
 });
 assert.equal(opened,0);
 const book=await call({action:"outline"});
 assert.deepEqual(data(book).outline,[
  {title:"第一章",page:4,depth:0},{title:"定义 １．２",page:6,depth:1},
  {title:"第二章",page:null,depth:0},{title:"定理 2.4",page:20,depth:1},
  {title:"不可解析",page:null,depth:0},{title:"越界",page:null,depth:0},{title:"负数",page:null,depth:0}]);
 assert.doesNotMatch(JSON.stringify(book),/外部页面|invalid.example|private|GoBack|附件/);
 assert.equal(book.Entry.Outcome,"returned");assert.deepEqual(book.Refs,[]);
 const u:ChatMessage={Id:"u",Role:"user",Text:"怎么算的？",Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
 record_read(u,book.Entry,book.Version);
 assert.match(reading_summary(u.Reading!,true),/目录（仅定位）/);
 const targeted=await call({action:"outline",query:"定义1.2"});
 assert.deepEqual(data(targeted).outline,[{title:"定义 １．２",page:6,depth:1}]);
 const miss=await call({action:"outline",query:"附录"});
 assert.equal(data(miss).has_bookmarks,true);assert.match(data(miss).next_if_needed,/更短/);
 assert.equal(miss.Entry.Outcome,"miss");assert.match(entry_text(miss.Entry,[]),/未找到/);
 assert.equal(opened,1);assert.deepEqual(pages,[]);
 assert.doesNotMatch(JSON.stringify(u.Reading),/定理|第一章|定义/);
 const chapter=await call({action:"read",page:6});
 u.Sources=chapter.Refs;
 assert.equal(returned_pages(u,u.Sources).size,0);
 record_read(u,chapter.Entry,chapter.Version);
 assert.deepEqual([...returned_pages(u,u.Sources).keys()],[6]);
 assert.deepEqual(pages,[6]);assert.equal(data(await call({action:"image"})).page,74);
});

test("only the requested bookmark batch is resolved; new query limits never cut off legitimate continuations",async()=>{
 const resolved:number[]=[];
 const {call}=fixture({
  numPages:400,
  async getOutline(){return Array.from({length:300},(_,i)=>({title:"节 "+(i+1),dest:[{num:i+1,gen:0}]}));},
  async getDestination(){throw Error("unexpected");},
  async getPageIndex(r){const n=(r as {num:number}).num;resolved.push(n);return n-1;}
 });
 const first=data(await call({action:"outline"}));
 assert.equal(first.next_offset,24);assert.equal(resolved.length,24);
 for(let i=0;i<10;i++)await call({action:"outline",query:"无"});
 await assert.rejects(call({action:"outline",query:"其他"}),/上限/);
 await assert.rejects(call({action:"outline",query:"其他",offset:24}),/上限/);
 let next=first.next_offset;
 while(next)next=data(await call({action:"outline",offset:next})).next_offset;
 assert.deepEqual(resolved,Array.from({length:300},(_,i)=>i+1));
 await assert.rejects(call({action:"outline",offset:24}),/上限/);
 assert.equal((await call({action:"image",page:399})).Entry.Page,399);
});

test("title text is bounded by the same per-turn budget and usable page images remain independent",async()=>{
 const {call}=fixture({
  numPages:400,
  async getOutline(){return Array.from({length:300},(_,i)=>({title:"字".repeat(500),dest:[i]}));},
  async getDestination(){return null;},async getPageIndex(){return 0;}
 });
 let offset=0;
 for(let i=0;i<12;i++){
  const r=data(await call({action:"outline",offset}));
  assert.equal(r.outline[0].title.length,120);
  offset=r.next_offset;
 }
 assert.equal(offset,266);
 await assert.rejects(call({action:"outline",offset}),/预算/);
 assert.equal((await call({action:"image",page:400})).Entry.Outcome,"returned");
});

test("stale destinations and cancellation during bookmark resolution do not leak even a partial directory",async()=>{
 for(const stop of ["stale","cancel"]){
  let stale=false;
  const f=fixture({
   numPages:96,
   async getOutline(){return [{title:"第一章",dest:[0]},{title:"第二章",dest:"key"}];},
   async getDestination(){return [{num:31,gen:0}];},
   async getPageIndex(){if(stop==="stale")stale=true;else f.reader.close(); throw Error("broken");}
  },()=>{if(stale)throw Error("原 PDF 已变化");});
  await assert.rejects(f.call({action:"outline"}),stop==="stale"?/已变化/:/取消/);
  assert.deepEqual(f.pages,[]);
 }
});

test("a corrupt or absent outline does not block directly reading a distant page",async()=>{
 for(const broken of [true,false]){
  const f=fixture({
   numPages:96,async getOutline(){if(broken)throw Error("private path");return null;},
   async getDestination(){return null;},async getPageIndex(){return 0;}
  });
  if(broken)await assert.rejects(f.call({action:"outline"}),/无法读取 PDF 书签/);
  else assert.deepEqual(data(await f.call({action:"outline"})).outline,[]);
  assert.equal((await f.call({action:"image",page:2})).Refs[0].Page,2);
  assert.deepEqual(f.pages,[2]);
 }
});
