// Pace only new prose. The message in history always contains all bytes already received.
export class TailInk {
 private frame:number|null=null;
 private node:Text|null=null;
 private target="";
 constructor(private win:Window, private doc:Document) {}
 finish():void { if(this.frame!==null)this.win.cancelAnimationFrame(this.frame); this.frame=null; if(this.node)this.node.data=this.target;this.node=null; }
 show(node:Text,target:string):void {
  if(this.node!==node)this.finish();
  if(!target.startsWith(node.data)||target.length-node.length>1600||this.doc.hidden||!this.win.requestAnimationFrame||this.win.matchMedia?.("(prefers-reduced-motion: reduce)").matches){
   this.finish();node.data=target;return;
  }
  this.node=node;this.target=target;
  if(this.frame!==null||node.length===target.length)return;
  let last=this.win.performance.now(); const deadline=last+120;
  const tick=(now:number)=>{
   this.frame=null;
   const remaining=this.target.length-node.length, fraction=Math.min(1,Math.max(1,now-last)/Math.max(1,deadline-last));
   let end=Math.min(this.target.length,node.length+Math.max(1,Math.ceil(remaining*fraction)));
   // Do not leave half of a supplementary character on screen.
   if(end<this.target.length&&/[\uD800-\uDBFF]/.test(this.target[end-1]))end++;
   node.appendData(this.target.slice(node.length,end));last=now;
   if(node.length<this.target.length)this.frame=this.win.requestAnimationFrame(tick);else this.node=null;
  };
  this.frame=this.win.requestAnimationFrame(tick);
 }
}
