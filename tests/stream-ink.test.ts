import { test } from "node:test";
import assert from "node:assert/strict";
import { TailInk } from "../src/stream-ink";
function fixture() {
 let time=0,callback:FrameRequestCallback|null=null,hidden=false,reduced=false;
 const win={performance:{now:()=>time},requestAnimationFrame:(cb:FrameRequestCallback)=>{assert.equal(callback,null);callback=cb;return 1;},cancelAnimationFrame:()=>{callback=null;},matchMedia:()=>({matches:reduced})};
 const node={data:"",get length(){return this.data.length},appendData(s:string){this.data+=s}};
 return {ink:new TailInk(win as unknown as Window,{get hidden(){return hidden}} as Document),node:node as unknown as Text,frame:(t:number)=>{time=t;const cb=callback;callback=null;cb?.(time);},pending:()=>!!callback,hide:()=>{hidden=true},reduce:()=>{reduced=true}};
}
test("burst is revealed across frames; extending it keeps the displayed prefix and whole Unicode characters",()=>{
 const f=fixture(),text="甲𝔤乙".repeat(32);f.ink.show(f.node,text);
 f.frame(16);const a=f.node.data;assert.ok(a.length>0&&a.length<text.length);assert.doesNotMatch(a,/[\uD800-\uDBFF]$/);
 f.ink.show(f.node,text+"完成");assert.equal(f.node.data,a);f.frame(65);assert.ok(f.node.length>a.length);f.frame(121);assert.equal(f.node.data,text+"完成");assert.equal(f.pending(),false);
});
test("corrections, hidden documents, reduced motion and large backlogs display the actual latest text immediately",()=>{
 for(const mode of ["correct","hide","reduce","large"]) {
  const f=fixture();f.ink.show(f.node,"原始正文".repeat(24));f.frame(16);
  if(mode==="hide")f.hide();if(mode==="reduce")f.reduce();
  const text=mode==="correct"?"更正":f.node.data+"新".repeat(mode==="large"?1601:32);
  f.ink.show(f.node,text);assert.equal(f.node.data,text);assert.equal(f.pending(),false);
 }
});

import {stream_frame} from "../src/stream-frame";
import {ready_prose} from "../src/stream-ink";
test("input, text and scroll share a single refresh; pending callbacks cancel independently",()=>{
 const f=fixture(), win=(f.ink as any).win, events:string[]=[];
 stream_frame(win,"scroll",()=>events.push("scroll:"+f.node.length));
 stream_frame(win,"input",()=>{events.push("input");f.ink.show(f.node,"数学".repeat(24));});
 const cancel=stream_frame(win,"ink",()=>events.push("obsolete"));
 cancel();f.frame(8);
 assert.deepEqual(events,["input","scroll:1"]);assert.ok(f.pending());
 f.ink.finish();assert.equal(f.node.length,48);assert.ok(!f.pending());
});
test("adequate prose drives every 120 Hz refresh without replaying the backlog; low rates stay honest",()=>{
 for(const hz of [60,120,165]){
  const f=fixture();let received="",updates=0,prior="";
  for(let i=0;i<hz*2;i++){
   if(Math.floor(10*i/hz)>Math.floor(10*(i-1)/hz)){
    received+="丙".repeat(24);f.ink.show(f.node,received);
   }
   f.frame((i+1)*1000/hz);
   if(prior!==f.node.data)updates++;
   assert.ok(received.startsWith(f.node.data));assert.ok(f.node.data.startsWith(prior));prior=f.node.data;
  }
  assert.ok(updates>=hz*2-1,hz+" Hz: "+updates);
  f.frame(2120);assert.equal(f.node.data,received);assert.ok(!f.pending());
 }
 const f=fixture();f.ink.show(f.node,"甲");f.frame(6);assert.ok(!f.pending());
});
test("do not retypeset an open inline expression for every delta",()=>{
 assert.equal(ready_prose("设 $x^"),"设 ");
 assert.equal(ready_prose("设 $x^2$，再取 $y"),"设 $x^2$，再取 ");
 assert.equal(ready_prose("计算 \\(v_x"),"计算 ");
 assert.equal(ready_prose("计算 \\(v_x\\)"),"计算 \\(v_x\\)");
 const literal="代码 `$x`，转义 \\$ 符号";
 assert.equal(ready_prose(literal),literal);
});

test("small bursts are spread across the measured inter-arrival interval, not four consecutive refreshes",()=>{
 const f=fixture();f.ink.show(f.node,"甲乙丙丁");
 f.frame(6);assert.equal(f.node.data,"甲");f.frame(24);assert.equal(f.node.data,"甲");
 f.frame(32);assert.equal(f.node.data,"甲乙");f.frame(57);assert.equal(f.node.data,"甲乙丙");
 f.frame(87);assert.equal(f.node.data,"甲乙丙丁");assert.ok(!f.pending());
});
