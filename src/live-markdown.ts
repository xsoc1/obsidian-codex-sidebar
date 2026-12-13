import { ready_prose, TailInk } from "./stream-ink";
import { Component } from "obsidian";
import { markdown_blocks } from "./markdown-blocks";

type Part = { from:number; raw:string; root:HTMLElement; component:Component; plain?:Text; prose?:{ node:Text; target:string } };
type Paint = (source:string, root:HTMLElement, component:Component)=>Promise<void>;

// Completed Markdown blocks keep their DOM (including MathJax and links). Only the open tail
// can change shape. Final messages take the usual whole-document renderer, including references.
export class LiveMarkdown {
 private parts:Part[]=[];private applied="";private wanted="";private working=false;private closed=false;
 private ink:TailInk;
 constructor(private body:HTMLElement,private paint:Paint){this.ink=new TailInk(body.ownerDocument.defaultView!,body.ownerDocument);}
 set(text:string):void {this.wanted=text;if(!this.closed&&!this.working&&this.applied!==text)void this.drain();}
 private async drain():Promise<void>{
  this.working=true;
  try {while(!this.closed&&this.wanted!==this.applied){const text=this.wanted;await this.update(text);this.applied=text;}}
  finally {this.working=false;}
 }
 private async update(text:string):Promise<void>{
  const append=text.startsWith(this.applied);
  const start=append?Math.max(0,this.parts.length-1):0, offset=this.parts[start]?.from??0;
  const blocks=markdown_blocks(text.slice(offset));
  for(const [i,b] of blocks.entries()){
   if(this.closed)return;
   const idx=start+i, old=this.parts[idx], tail=i===blocks.length-1;
   const raw=tail && b.Kind==="paragraph" ? ready_prose(b.Text) : b.Text;
   if(old && append && b.Kind==="math" && !b.Closed && old.root.getAttribute("aria-label")==="公式生成中"){
    old.raw=raw;continue;
   }
   if(old?.raw===raw){old.from=offset+b.From;continue;}
   // Only extend literal prose already painted as the final direct text child of a
   // paragraph. Formatting, links, newlines, corrections and new math go through the SDK.
   const prose=old?.prose;
   if(append && tail && prose && b.Kind==="paragraph" && raw.startsWith(old.raw) &&
      prose.node===old.root.lastElementChild?.lastChild && /^[\p{Script=Han}，。；、：！？“”‘’（）]+$/u.test(raw.slice(old.raw.length))){
    prose.target+=raw.slice(old.raw.length);old.raw=raw;old.from=offset+b.From;
    this.ink.show(prose.node,prose.target);continue;
   }
   const simple=b.Kind==="paragraph" && /^[\p{L}\p{N} ，。；、：！？“”‘’（）,.!?;]+$/u.test(raw) && !/www\./i.test(raw);
   if(simple&&old?.plain&&raw.startsWith(old.raw)){
    old.from=offset+b.From;old.raw=raw;if(tail)this.ink.show(old.plain,raw);else{this.ink.finish();old.plain.data=raw;}continue;
   }
   const root=this.body.ownerDocument.createElement("div");root.className="codex-live-block";
   const component=new Component();component.load();const part:Part={from:offset+b.From,raw,root,component};
   if(simple){
    const node=this.body.ownerDocument.createTextNode("");root.appendChild(this.body.ownerDocument.createElement("p")).appendChild(node);part.plain=node;
   }else if(b.Kind==="code"&&/^\s*(?:`{3,}|~{3,})codex-ui\b/.test(raw)){
    root.textContent="正在整理交互说明…";
   }else if(!raw || b.Kind==="math"&&!b.Closed){
    root.textContent="…";root.setAttribute("aria-label","公式生成中");
   }else{
    try{await this.paint(raw,root,component);}catch{root.textContent=raw;}
   }
   if(this.closed||(!this.wanted.startsWith(text)&&this.wanted!==text)){component.unload();return;}
   const was=old?.root.textContent??"";
   this.ink.finish();
   if(old){old.root.replaceWith(root);old.component.unload();}else this.body.appendChild(root);
   this.parts[idx]=part;
   if(part.plain){if(tail&&append){part.plain.data=raw.startsWith(was)?was:"";this.ink.show(part.plain,raw);}else part.plain.data=raw;}
   else if(tail&&append&&b.Kind==="paragraph"){
    // Keep typeset math atomic; reveal only the trailing ordinary text node.
    const n=root.lastElementChild?.lastChild, all=root.textContent??"";
    if(raw.endsWith("$") && root.lastElementChild?.tagName==="P" && root.querySelector("mjx-container,.math")){
     const suffix=root.ownerDocument.createTextNode("");
     root.lastElementChild.appendChild(suffix);
     part.prose={node:suffix,target:""};
    }else if(n?.nodeType===3 && n.parentElement?.tagName==="P" && n.textContent && raw.endsWith(n.textContent) &&
       /[\p{Script=Han}，。；、：！？）]$/u.test(raw)){
     part.prose={node:n as Text,target:n.textContent};
    }
    if(n?.nodeType===3&&all.startsWith(was)&&!n.parentElement?.closest("mjx-container,code,pre")){
     const leaf=n as Text,value=leaf.data,keep=Math.max(0,was.length-(all.length-value.length));
     if(keep<value.length){leaf.data=value.slice(0,keep);this.ink.show(leaf,value);}
    }
   }
  }
  for(const p of this.parts.splice(start+blocks.length)){p.root.remove();p.component.unload();}
 }
 dispose():void{this.closed=true;this.ink.finish();for(const p of this.parts)p.component.unload();this.parts=[];}
}
