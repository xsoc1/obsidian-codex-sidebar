import test from "node:test";
import assert from "node:assert/strict";
import { focus_region, pdf_spot_label, visible_part } from "../src/pdf/reading-spot";
import { capture_fixture } from "./fixtures/context-capture";
import { build_prompt } from "../src/prompt";
import { history_items } from "../src/history";
import { position_label } from "../src/reading-position";
import { PdfLookup, pdf_focus } from "../src/pdf/lookup";
import { returned_pages } from "../src/interactive/pdf-reading";
import { record_read, entry_text } from "../src/reading-log";
import { validate_source_reference, answer_sources } from "../src/sources";
import type { ChatMessage } from "../src/history";

const bounds=(left:number,top:number,right:number,bottom:number)=>({left,top,right,bottom});
test("intersection and tap are normalized in displayed page axes including horizontal scroll, zoom and rotation",()=>{
 const page=bounds(-360,-80,840,720), scroller=bounds(0,0,600,480);
 for(const Rotation of [0,90,180,270]){
  const v=visible_part(page,scroller,Rotation,{X:570,Y:460})!;
  assert.deepEqual(v,{Left:.3,Top:.1,Right:.8,Bottom:.7,Rotation,Point:{X:.775,Y:.675}});
  assert.equal(pdf_spot_label(v),"下部点选");
  assert.deepEqual(focus_region({...v,Point:undefined}),{X:.3,Y:.1,Width:.5,Height:.6});
  assert.ok(focus_region(v)!.Height<.3);
 }
 assert.equal(visible_part(page,scroller,45),undefined);
 assert.equal(visible_part(page,bounds(999,10,1040,40),0),undefined);
 assert.equal(visible_part(bounds(0,0,0,0),scroller,0),undefined);
 assert.equal(focus_region(visible_part(page,page,90)!),undefined);
 assert.deepEqual(focus_region(visible_part(page,page,90,{X:839,Y:719})!),{X:0,Y:.79,Width:1,Height:.21});
});

function setup(){
 const {Capture:c}=capture_fixture();
 const file={path:"读本.pdf",extension:"pdf"};
 let moved=0, selected=false,rotation=90;
 const s:any={getBoundingClientRect:()=>bounds(0,0,600,450),querySelectorAll:()=>surfaces};
 const surfaces:any[]=[5,6].map((N,i)=>({
  parentElement:{dataset:{pageNumber:String(N)},contains:()=>true},
  getBoundingClientRect:()=>i===0?bounds(0,-500+moved,600,100+moved):bounds(0,110+moved,600,710+moved),
  closest:()=>s,ownerDocument:{getSelection:()=>({isCollapsed:!selected})}
 }));
 const root={isConnected:true,querySelector:()=>s,contains:(obj:any)=>surfaces.includes(obj)};
 const view:any={file,containerEl:root,getViewType:()=>"pdf",viewer:{child:{file,pdfViewer:{pdfViewer:{
  getPageView:(i:number)=>({div:surfaces[i-4].parentElement,viewport:{rotation}})
 }}}}};
 c.LastView=view;
 const tap=(arg:any={})=>{
  const e:any={isPrimary:true,type:"pointerup",pointerId:22,button:0,clientX:300,clientY:45,
   target:{closest:(sel:string)=>sel.includes("data-page-number")?{querySelector:()=>surfaces[0]}:null}};
  c.Spot.start(e);return c.Spot.finish(view,{...e,...arg});
 };
 return {c,tap,s,move:()=>moved++,rotate:()=>rotation=180,select:()=>selected=true};
}
test("an intentional tap wins over the larger page, never follows a drag/selection, expires on scroll or layout change",()=>{
 const {c,tap,s,move,rotate,select}=setup();
 assert.equal(c.reading_position().ReadingPage,6);
 assert.equal(tap(),true);
 const at=c.reading_position();
 assert.equal(at.ReadingPage,5);assert.deepEqual(at.PdfView.Point,{X:.5,Y:.9083});
 assert.match(position_label(at),/第 5 页 · 下部点选/);
 assert.equal(c.Spot.scroll({}),false);assert.equal(c.Spot.scroll(s),true);
 assert.equal(c.reading_position().ReadingPage,6);
 tap();move();assert.equal(c.reading_position().ReadingPage,6);
 tap();rotate();assert.equal(c.reading_position().PdfView.Point,undefined);
 assert.equal(tap({clientY:65}),false);assert.equal(tap({pointerId:9}),false);
 select();assert.equal(tap(),false);
 assert.deepEqual(at.PdfView.Point,{X:.5,Y:.9083});
});
test("frozen focus is a coordinate, not an attachment: replay ignores the new view; a focused crop has separate evidence",async()=>{
 const {c,tap,s}=setup();tap();
 const at=c.reading_position();
 at.PdfView.untrusted="never-expose";at.PdfView.Point.private="never-expose";
 const user:ChatMessage={Id:"u",Role:"user",Text:"解释这里",Context:at,Sources:[],Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
 const original=build_prompt(user.Text,at);
 assert.match(original,/"tap":\[0.5,0.9083\]/);assert.doesNotMatch(original,/never-expose|data:image/);
 assert.deepEqual(answer_sources([],user),[]);
 c.Spot.scroll(s);assert.equal(c.reading_position().ReadingPage,6);
 const replay=history_items([JSON.parse(JSON.stringify(user))]);
 assert.equal(replay[0].content.length,1);assert.equal(replay[0].content[0].text,original);
 const focus=pdf_focus(user)!;let opened=0;
 const l=new PdfLookup(focus,async path=>{
  opened++;assert.equal(path,at.Path);
  return {Version:"d".repeat(64),Pages:20,check(){},async text(){return "";},
   async image(page,angle){assert.equal(page,5);assert.equal(angle,90);return "whole";},
   async focus(page,angle,area){
    assert.equal(page,5);assert.equal(angle,90);assert.deepEqual(area,focus_region(at.PdfView));
    return {Url:"crop",Region:{...area,Rotation:90,PageHeight:800,PageWidth:600,Scale:2}};
   }};
 });
 const send=(args:object,vision=true)=>l.run(args,vision,()=>true);
 await assert.rejects(send({action:"focus",page:6}),/参数/);
 await assert.rejects(send({action:"focus",box:[1,2,3,4]}),/参数/);
 await assert.rejects(send({action:"focus"},false),/不支持图像/);
 assert.equal(opened,0);
 const crop=await send({action:"focus"});record_read(user,crop.Entry,crop.Version);user.Sources!.push(...crop.Refs);
 assert.deepEqual(crop.Result.contentItems[1],{type:"inputImage",imageUrl:"crop"});
 assert.equal(validate_source_reference(crop.Refs[0]).ImageKind,"region");assert.equal(crop.Refs[0].Truncated,true);
 assert.equal(returned_pages(user,user.Sources!).get(5)?.ImageKind,"region");
 assert.match(entry_text(crop.Entry,[]),/局部图/);
 const whole=await send({action:"image"});record_read(user,whole.Entry,whole.Version);user.Sources!.push(...whole.Refs);
 assert.equal(returned_pages(user,user.Sources!).get(5)?.ImageKind,"page");assert.equal(opened,1);
 assert.doesNotMatch(JSON.stringify(user.Reading),/data:image|crop|never-expose/);
});
test("late output cannot escape a cancelled reading area, and a page-only snapshot cannot acquire a crop",async()=>{
 const {c,tap}=setup();tap();
 const fresh=pdf_focus({Role:"user",Id:"u",Text:"?",Context:c.reading_position()})!;
 const l=new PdfLookup(fresh,async()=>({Version:"d".repeat(64),Pages:7,check(){},async text(){return "";},async image(){return "";},
  async focus(n,Rotation,R){l.close();return {Url:"late",Region:{...R,Rotation,Scale:1,PageWidth:10,PageHeight:20}};}
 }));
 await assert.rejects(l.run({action:"focus"},true,()=>true),/取消/);
 const old=new PdfLookup({...fresh,View:undefined},async()=>{throw Error("opened");});
 await assert.rejects(old.run({action:"focus"},true,()=>true),/没有可用/);
});
