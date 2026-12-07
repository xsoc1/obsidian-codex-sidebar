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
