// Run in an open Obsidian sidebar; synthetic owner, no vault writes or inference.
exports.measure=async(app)=>{
 const real=app.workspace.getLeavesOfType("codex-sidebar-view")[0]?.view;if(!real)throw Error("Open the sidebar first");
 const first="先固定一个向量，再比较两个算子。", extra="令两个算子依次作用在同一个向量上，便能比较两种复合次序的差。".repeat(5);
 const a={Role:"assistant",Id:"synthetic-answer",TurnId:"synthetic-turn",Text:first};
 const owner={State:{Settings:{},Sessions:[]},Session:{Id:"synthetic-session",Messages:[a]},Busy:true,TurnId:a.TurnId,Capture:{LastView:null},Remote:{Enabled:false},refresh(){}};
 // ItemView appends a workspace-leaf-content in its constructor. Never use the live leaf.
 const leaf={app,history:{backHistory:[],forwardHistory:[]},containerEl:document.createElement("div")};
 const v=new real.constructor(leaf,owner),el=document.body.createDiv({cls:"codex-messages"});el.style.cssText="position:fixed;left:-10000px;width:320px;height:250px";v.MessagesElement=el;v.Opened=true;
 try{
  const delay=t=>new Promise(r=>setTimeout(r,t));await v.render_messages();await delay(160);
  const node=el.querySelector("[data-message-id]");a.Text+=extra;v.history_changed(owner.Session.Id,[a.Id]);const work=v.render_messages();
  const states=new Set();for(let i=0;i<18;i++){await delay(12);states.add(el.querySelector(".codex-message-body")?.textContent?.length??0)}await work;
  const same=node===el.querySelector("[data-message-id]"),n=[...states].filter(n=>n>first.length&&n<a.Text.length).length;
  a.CompletionStatus="completed";owner.Busy=false;owner.TurnId=null;v.history_changed(owner.Session.Id,[a.Id]);await v.render_messages();
  const finalExact=el.querySelector(".codex-message-body")?.textContent?.trim()===a.Text;
  delete a.CompletionStatus;owner.Busy=true;owner.TurnId=a.TurnId;
  const change=async text=>{a.Text=text;v.history_changed(owner.Session.Id,[a.Id]);await v.render_messages();};
  await change("先看公式。\n\n$$\nf(x)=x+1\n$$\n\n继续说明。");
  for(let i=0;i<40&&!el.querySelector("mjx-container");i++)await delay(25);
  const formula=el.querySelector("mjx-container");await change(a.Text+extra);await delay(165);
  const stableMath=!!formula&&formula===el.querySelector("mjx-container");
  await change("改为另一段。");await delay(160);
  return {sameLiveCard:same,intermediateLengths:n,finalExact,stableMath,corrected:el.querySelector(".codex-message-body")?.textContent?.trim()===a.Text,visible:document.visibilityState,reduced:matchMedia("(prefers-reduced-motion: reduce)").matches};
 }finally{v.Opened=false;v.MessageList?.dispose();el.remove();v.containerEl.remove()}
};
