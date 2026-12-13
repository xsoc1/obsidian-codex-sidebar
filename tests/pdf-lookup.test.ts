import { test } from "node:test";
import assert from "node:assert/strict";
import { PdfLookup, pdf_focus } from "../src/pdf/lookup";
import { position_snapshot } from "../src/reading-position";
import { validate_source_reference, source_label } from "../src/sources";
import type { ChatMessage } from "../src/history";

const active=()=>true;
const focus={Path:"示例.pdf",Page:20,Version:"b".repeat(64),Images:1};
function setup(content:(page:number)=>string, images=1){
 const opened:string[]=[], pages:number[]=[];
 const lookup=new PdfLookup({...focus,Images:images},async path=>{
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
 assert.deepEqual(f.pages.slice(0,3),[20,19,21]);assert.equal(f.pages.length,25);
 assert.equal(Math.min(...f.pages),8);assert.equal(Math.max(...f.pages),32);
 const page=await f.call({action:"read",page:19});
 assert.match(data(page).excerpts[0].text,/3v_x/);
 assert.match(source_label(validate_source_reference(page.Refs[0])),/PDF 第 19 页.*实际补读/);
 assert.deepEqual(f.opened,[focus.Path]);assert.equal(f.pages.length,25);
 assert.deepEqual((await f.call({action:"read",page:18})).Refs,[]);
});

test("scan images are tool output only, share the two-image cap even concurrently, and require vision",async()=>{
 const f=setup(()=>"");
 await assert.rejects(f.call({action:"image"},false),/不支持/);
 assert.deepEqual(f.opened,[]);
 const [first,second]=await Promise.allSettled([f.call({action:"image"}),f.call({action:"image",page:19})]);
 assert.equal(first.status,"fulfilled");assert.equal(second.status,"rejected");
 assert.deepEqual(first.value.Result.contentItems[1],{type:"inputImage",imageUrl:"scan20"});
 assert.equal(first.value.Refs[0].ImageKind,"page");assert.ok(!JSON.stringify(first.value.Refs).includes("scan20"));
 assert.equal(data(first.value).images_remaining,0);
 await assert.rejects(setup(()=>"x",2).call({action:"image"}),/额度/);
});

test("lookup forbids path arguments, distant pages, stale data, late completions and over-budget requests",async()=>{
 const f=setup(()=>"字".repeat(36000));
 for(const args of [{action:"read",path:"other.pdf"},{action:"read",page:7},{action:"read",offset:-1},{action:"search",query:" "},{action:"write"}])
  await assert.rejects(f.call(args));
 assert.deepEqual(f.opened,[]);
 for(let i=0;i<4;i++){
  const result=await f.call({action:"read",offset:i*8000});
  assert.equal(data(result).excerpts[0].next_offset,(i+1)*8000);assert.equal(result.Refs[0].Truncated,true);
 }
 await assert.rejects(f.call({action:"read",offset:32000}),/预算/);
 const g=setup(()=>"a");
 for(let i=0;i<10;i++)await g.call({action:"read"});
 await assert.rejects(g.call({action:"read"}),/上限/);
 const stale=new PdfLookup(focus,async()=>({Pages:30,Version:"changed",check(){},async text(){throw Error("leaked");},async image(){return "";}}));
 await assert.rejects(stale.run({action:"read"},true,active),/版本/);
 const late=setup(()=>{late.lookup.close();return "sensitive";});
 await assert.rejects(late.call({action:"read"}),/取消/);
});
