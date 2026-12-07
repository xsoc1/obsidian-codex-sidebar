// Run run(app) through Obsidian eval on an idle installed sidebar. No vault or chat writes.
// Returns a cleanup callback through the supplied holder so the caller may inspect the modal.
exports.run = async (app,holder) => {
 const real=app.workspace.getLeavesOfType("codex-sidebar-view")[0]?.view;
 if(!real || typeof real.pair_controls!=="function") throw Error("Open the candidate sidebar first");
 const v=Object.create(real), root=document.body.createDiv({cls:"codex-pair-native-fixture"});
 root.style.cssText="position:fixed;inset:0;z-index:20;background:var(--background-primary);padding:30px;overflow:auto";
 root.createEl("h3",{text:"原文对读"});const panel=root.createDiv({cls:"codex-sidebar"}); panel.style.cssText="width:min(360px,100%);height:auto";
 const A={Path:"样本/甲.md",Kind:"选区",Mode:"编辑",Mapping:"源文本",Text:"先给定点，再选取门槛。",SelectedText:"先给定点，再选取门槛。",Version:"fixture",CapturedAt:"fixture",LineStart:1,LineEnd:1,Truncated:false};
 const B={...A,Text:"同一个门槛适用于所有点。",SelectedText:"同一个门槛适用于所有点。",LineStart:8,LineEnd:8};
 const f=path=>({path,extension:"md",basename:path.split("/").pop(),stat:{size:80}});
 const a=f(A.Path), d=f("样本/量词.md"), e=f("样本/加法.md"); a.parent={children:[a,d,e]};
 const files={[a.path]:a,[d.path]:d,[e.path]:e}, texts={[d.path]:"一致收敛要求同一个门槛适用于所有点。给定 $\\varepsilon>0$，先选 $N$。",[e.path]:"矩阵的加法按分量进行。"};
 const mock={vault:{getFileByPath:path=>files[path],cachedRead:async f=>texts[f.path]},metadataCache:{getFileCache:f=>f===a?{links:[{link:e.path}]}:{},getFirstLinkpathDest:()=>e},workspace:{getLeavesOfType:()=>[]}};
 v.Owner={Session:{Id:"fixture",Messages:[]},State:{Settings:{AttachContext:true}},Capture:{Snapshot:A,capture:async()=>B},AnswerQuote:null};
 v.draft_scope=()=>"native-fixture";v.input_blocked=()=>false;v.Input={value:"比较选取门槛的顺序"};v.MessagesElement=panel;
 let current=A;v.material_snapshot=()=>current;v.accept_attachment=p=>(current=p,true);
 const disposers=[], modalSet=new Set(document.querySelectorAll(".modal-container"));
 const clean=()=>{for(const m of document.querySelectorAll(".modal-container"))if(!modalSet.has(m))m.querySelector(".modal-close-button,.modal-header-button")?.click();for(const fn of disposers)fn();root.remove();};
 holder.clean=clean;
 const click=(parent,label)=>{const b=[...parent.querySelectorAll("button")].find(b=>b.textContent===label);if(!b)throw Error("missing "+label);b.click();};
 const settle=()=>new Promise(r=>setTimeout(r,100));
 try {
  v.pair_controls(panel,A);click(panel,"留作对照");await settle();if(current.Pair?.Mode!=="pin")throw Error("pin");
  const pinned=current;panel.empty();v.pair_controls(panel,current);click(panel,"用当前选区作乙段");await settle();if(current.Pair?.Items[0].Text!==B.Text)throw Error("manual");
  current=pinned;v.Owner.Capture.Snapshot=B;v.Owner.Capture.capture=async()=>null;
  const cached=async()=>{panel.empty();v.pair_controls(panel,current);click(panel,"用当前选区作乙段");await settle();const m=[...document.querySelectorAll(".modal-container")].find(x=>!modalSet.has(x));if(current!==pinned||!m?.textContent.includes(B.Text))throw Error("cache silently accepted");return m;};
  const stale=await cached();v.Owner.Capture.Snapshot=A;click(stale,"使用这段作乙段");await settle();if(current!==pinned)throw Error("stale accepted");
  v.Owner.Capture.Snapshot=B;click(await cached(),"使用这段作乙段");await settle();if(current.Pair?.Mode!=="manual")throw Error("cache confirmation");
  current=A;panel.empty();Object.defineProperty(v,"app",{value:mock,configurable:true});v.pair_controls(panel,A);click(panel,"AI 跨文件对读");await settle();
  if(current.Pair?.Mode!=="agent" || current.Pair.Items.length!==2)throw Error("agent shortlist");
  Object.defineProperty(v,"app",{value:app,configurable:true});panel.empty();
  const original=current;v.pair_controls(panel,current);click(panel,"查看待发送候选");await settle();
  const row=[...document.querySelectorAll(".modal-container .codex-paired-excerpt")].find(x=>x.textContent.includes(e.path));click(row,"移除此文件");await settle();
  if(current.Pair.Items.some(x=>x.Path===e.path)||original.Pair.Items.length!==2)throw Error("candidate removal");
  const i=current.Pair.Items.findIndex(x=>x.Path===d.path);const key="B"+(i+1);
  const user={Id:"pair-u",Role:"user",TurnId:"original",Text:"两个门槛的差别是什么？",Context:current};
  const ans={Id:"pair-a",Role:"assistant",TurnId:"original",Text:"甲段[先给定点](#pair-A)；乙段要求[同一个门槛适用于所有点](#pair-"+key+")。\n\n对读来源："+key,CompletionStatus:"completed"};
  const node=await v.render_card(ans,[user,ans]);disposers.push(node.Dispose); panel.append(node.Element);
  const buttons=panel.querySelectorAll("button.codex-paired-citation");if(buttons.length!==2)throw Error("citation buttons: "+buttons.length);
  buttons[1].click();await settle();
  const getModal=()=>[...document.querySelectorAll(".modal-container")].find(m=>!modalSet.has(m));
  const single=getModal();if(!single?.textContent.includes(d.path)||!single.querySelector("blockquote")?.textContent.includes("同一个门槛"))throw Error("wrong frozen quote");
  single.querySelector(".modal-close-button,.modal-header-button").click();click(panel,"对读原文 · 甲 / 乙");await settle();
  const m=getModal();if(m.querySelectorAll(".codex-paired-excerpt").length!==2 || !m.textContent.includes(A.Path)||!m.textContent.includes(d.path)||m.textContent.includes(e.path))throw Error("wrong pair");
  return {manual:true,cachedConfirm:true,staleRejected:true,removedFile:true,agentCandidates:current.Pair.Items.length,citations:buttons.length,frozenSides:2,math:m.querySelectorAll("mjx-container").length};
 } catch(err){clean();throw err;}
};
