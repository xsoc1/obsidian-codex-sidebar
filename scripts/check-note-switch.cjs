// Run in a disposable vault with two already-linked Markdown notes and distinguishable answers.
// Paths and markers are provided by the caller. No questions, edits or synthetic events.
exports.measure = async (app, paths, markers) => {
 const p=app.plugins.getPlugin("codex-sidebar"), router=p?.NoteSessions;
 const leaf=app.workspace.getLeavesOfType("markdown")[0], view=app.workspace.getLeavesOfType("codex-sidebar-view")[0]?.view;
 if(!view || !leaf || !router?.Data.Enabled || paths.length!==2 || markers.length!==2 || paths[0]===paths[1] || markers.some(x=>!x) || markers[0]===markers[1]) throw Error("需要两个不同的已关联样本和可见侧栏");
 const notes=paths.map((path,i)=>{
  const file=app.vault.getFileByPath(path), id=router.Data.Links.find(l=>l.Path===path)?.SessionId;
  if(!file || file.extension!=="md" || !p.State.Sessions.find(s=>s.Id===id)?.Messages.some(m=>m.Role==="assistant" && m.Text.includes(markers[i]))) throw Error("样本或关联回答缺失");
  return {file,id,marker:markers[i]};
 });
 const wait=t=>new Promise(resolve=>setTimeout(resolve,t)), samples=[];
 for(let i=0;i<8;i++){
  if(p.note_switch_blocked() || router.Switching) throw Error("当前会话正在使用");
  const {file,id,marker}=notes[i%2], start=performance.now();let ready,shown;
  await leaf.openFile(file,{active:true});
  while(performance.now()-start<6000){
   const elapsed=Math.round(performance.now()-start);
   if(p.Session.Id===id && !router.Switching && !router.Pending) ready??=elapsed;
   if(view.MessagesElement.textContent.includes(marker)) shown??=elapsed;
   if(ready!==undefined && shown!==undefined) break;
   await wait(5);
  }
  if(ready===undefined || shown===undefined) throw Error("超时：未显示目标回答或未完成切换");
  if(i>=2)samples.push({ready,shown,both:Math.max(ready,shown)});
  await wait(50);
 }
 await p.SaveQueue;
 return samples;
};
