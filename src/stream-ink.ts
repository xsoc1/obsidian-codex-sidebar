import { stream_frame } from "./stream-frame";

// Only the visible suffix is paced. History always holds all received bytes.
// Interpolate by elapsed time, not "ceil(remaining / frames)": rounding every
// step up exhausted medium bursts well before the next delta on fast screens.
export class TailInk {
 private cancel:(()=>void)|null=null;
 private node:Text|null=null;
 private target="";
 private start=0;
 private from=0;
 private duration=0;
 private lastArrival=-Infinity;
 private gap=98;
 constructor(private win:Window, private doc:Document) {}
 finish():void {
  this.cancel?.();this.cancel=null;
  if(this.node && this.node.data!==this.target)this.node.data=this.target;
  this.node=null;this.target="";this.lastArrival=-Infinity;
 }
 show(node:Text,target:string):void {
  if(this.node && this.node!==node)this.finish();
  if(!target.startsWith(node.data)||this.node&&!target.startsWith(this.target)||
     target.length-node.length>1600||this.doc.hidden||!this.win.requestAnimationFrame||
     this.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches){
   this.finish();node.data=target;return;
  }
  if(node.length===target.length || (this.node && this.target===target))return;
  const now=this.win.performance.now(), delta=now-this.lastArrival;
  if(delta>0 && delta<=250)this.gap=this.gap*.7+delta*.3;
  else if(delta>250)this.gap=98;
  this.lastArrival=now;
  this.node=node;
  // Coalesce fine-grained updates without continually restarting the timer.
  if(!this.cancel || (target.length-this.target.length>2 && now-this.start>=32)){
   this.start=now;this.from=node.length;
   this.duration=Math.min(116,Math.max(24,this.gap+8));
  }
  this.target=target;
  this.cancel??=stream_frame(this.win,"ink",this.tick);
 }
 private tick=(now:number)=>{
  this.cancel=null;
  const node=this.node!;
  if(this.doc.hidden){this.finish();return;}
  // rAF timestamps precede performance.now() sampled in this frame's input phase.
  this.start=Math.min(this.start,now);
  const progress=Math.min(1,(now-this.start)/this.duration);
  // Reveal the first glyph immediately, then distribute sparse bursts across
  // the observed interval instead of exhausting four characters in four ticks.
  let end=Math.min(this.target.length,this.from+1+Math.floor((this.target.length-this.from)*progress));
  if(end<this.target.length&&/[\uD800-\uDBFF]/.test(this.target[end-1]))end++;
  if(end>node.length)node.appendData(this.target.slice(node.length,end));
  if(node.length<this.target.length)this.cancel=stream_frame(this.win,"ink",this.tick);
  else {this.node=null;this.target="";}
 };
}

// Keep an unfinished inline formula out of the incremental Markdown renderer.
// The final render always receives the original, unfiltered Markdown.
export function ready_prose(raw:string):string {
 if(!raw.includes("$")&&!raw.includes("\\("))return raw;
 let start=-1, close="";
 for(const match of raw.matchAll(/\x60[^\x60]*\x60|\\[\\$()]|\$/g)){
  const t=match[0];
  if(start>=0){if(t===close)start=-1;}
  else if(t==="\\(" || t==="$" && !/\s/.test(raw[match.index!+1]??"")){
   start=match.index!;close=t==="$"?"$":"\\)";
  }
 }
 return start===-1?raw:raw.slice(0,start);
}
