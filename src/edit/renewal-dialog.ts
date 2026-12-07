import { Modal,type App } from "obsidian";
import type { ContextSnapshot } from "../prompt";
export function confirm_renewal(app:App,s:ContextSnapshot,signal:AbortSignal):Promise<boolean>{
 if(signal.aborted)return Promise.resolve(false);
 return new Promise(resolve=>{
  const m=new Modal(app);let use=false;
  const cancel=()=>m.close();
  m.onOpen=()=>{
   m.titleEl.setText("笔记已变化，使用这段原文？");
   m.contentEl.createEl("p",{text:s.Path+" · 第 "+((s.LineStart??0)+1)+" 行。原选区在当前版本中仍只出现一次。"});
   m.contentEl.createEl("pre",{text:s.SelectedText,cls:"codex-renewal-text"});
   const actions=m.contentEl.createDiv({cls:"modal-button-container"});
   actions.createEl("button",{text:"取消",attr:{type:"button"}}).onclick=cancel;
   actions.createEl("button",{text:"用当前版本生成预览",cls:"mod-cta",attr:{type:"button"}}).onclick=()=>{use=true;m.close();};
  };
  m.onClose=()=>{signal.removeEventListener("abort",cancel);m.contentEl.empty();resolve(use&&!signal.aborted);};
  signal.addEventListener("abort",cancel,{once:true});m.open();
 });
}
