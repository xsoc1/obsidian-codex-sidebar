// Run in a visible renderer. No workspace leaf, history, SDK markup or model.
import {MessageList} from "../../src/message-list";
import {LiveMarkdown} from "../../src/live-markdown";

export async function measure(count=24) {
 if(document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches)throw Error("Requires a visible window with motion enabled");
 const root=document.createElement("div");
 root.style.cssText="position:fixed;left:-10000px;top:0;width:340px;height:210px;overflow:auto;pointer-events:none";
 document.body.appendChild(root);
 const list=new MessageList(root), source={Text:""}, body=document.createElement("div");
 const live=new LiveMarkdown(body,async()=>{throw Error("Expected plain prose");});
 const next=()=>new Promise<number>(resolve=>requestAnimationFrame(resolve));
 try {
  await list.update("test",[{Id:"answer",Key:"answer",StreamSource:source,Render:async()=>({
   Element:body,SetText:text=>live.set(text),Dispose:()=>live.dispose()
  })}],()=>true);
  const changes:number[]=[];
  let sent=0, text="", frames=0;
  const start=await next();let now=start;
  while(now-start<2000){
   if(sent<20 && now-start>=100*sent){
    source.Text+="甲".repeat(count);sent++;
    if(!list.queue_text("answer",source,()=>true))throw Error("Card unavailable");
   }
   now=await next();frames++;
   if(body.textContent!==text){text=body.textContent!;changes.push(now);}
   if(!source.Text.startsWith(text))throw Error("Invalid prefix");
  }
  const elapsed=now-start;
  while(now-start<2250)now=await next();
  if(sent!==20||body.textContent!==source.Text)throw Error("Missing text");
  const intervals=changes.slice(1).map((t,i)=>t-changes[i]).sort((a,b)=>a-b);
  return {charsPerBurst:count,displayHz:+(frames*1000/elapsed).toFixed(1),updatesPerSecond:+(changes.length*1000/elapsed).toFixed(1),
   gapMaxMs:+intervals.at(-1)!.toFixed(1),gapP95ms:+intervals[Math.floor(intervals.length*.95)].toFixed(1),exact:true};
 } finally {list.dispose();root.remove();}
}
