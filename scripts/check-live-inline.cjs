// Native Obsidian, disposable offscreen transcript; no vault or network changes.
exports.measure=async app=>{
 const real=app.workspace.getLeavesOfType("codex-sidebar-view")[0]?.view;
 if(!real)throw Error("Open the sidebar first");
 const a={Role:"assistant",Id:"sample-answer",TurnId:"sample-turn",Text:"固定 $x=1$，现在依次说明"};
 const owner={State:{Settings:{},Sessions:[]},Session:{Id:"synthetic-inline",Messages:[a]},Busy:true,TurnId:a.TurnId,Capture:{LastView:null},Remote:{Enabled:false},refresh(){}};
 // ItemView appends a workspace-leaf-content in its constructor. Never use the live leaf.
 const leaf={app,history:{backHistory:[],forwardHistory:[]},containerEl:document.createElement("div")};
 const v=new real.constructor(leaf,owner), el=document.body.createDiv({cls:"codex-messages"});
 el.style.cssText="position:fixed;left:-10000px;width:340px;height:280px";v.MessagesElement=el;v.Opened=true;
 const sleep=t=>new Promise(r=>setTimeout(r,t));
 try{
  await v.render_messages();
  for(let i=0;i<80&&!el.querySelector("mjx-container");i++)await sleep(25);
  const math=el.querySelector("mjx-container");
  if(!math)throw Error("inline math missing");
  const paragraph=math.closest("p"),nodes=new Set([math]);
  for(let i=0;i<8;i++){
   a.Text+="下一步";v.history_changed(owner.Session.Id,[a.Id]);await v.render_messages();
   await sleep(95);nodes.add(el.querySelector("mjx-container"));
  }
  await sleep(200);
  const exact=el.querySelector(".codex-message-body").textContent.endsWith("现在依次说明"+"下一步".repeat(8));
  const stable=math===el.querySelector("mjx-container");
  a.Text+="，再看 $y=2$。";v.history_changed(owner.Session.Id,[a.Id]);await v.render_messages();
  for(let i=0;i<60&&el.querySelectorAll("mjx-container").length!==2;i++)await sleep(25);
  return {distinctMathNodes:nodes.size,exact,stable,paragraph:!!paragraph,nextFormula:el.querySelectorAll("mjx-container").length===2,visibility:document.visibilityState};
 }finally{v.Opened=false;v.MessageList?.dispose();el.remove();v.containerEl.remove();}
};
