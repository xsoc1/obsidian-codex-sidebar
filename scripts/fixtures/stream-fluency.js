// Synthetic turn; no real notes, network, disk history or credentials.
window.measure_stream = async () =>
{
	const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
	const root = document.body.createDiv(); root.style.cssText = "width:400px;height:700px";
	const scope = "fluency-" + crypto.randomUUID();
	const answer = { Id:"answer", Role:"assistant", TurnId:"turn", Text:"从定义出发，取任意向量。" };
	const session = { Id:"original", Title:"原创建模样本", Messages:[
		...Array.from({length:20}, (_,i)=>({Id:"old"+i, Role:"assistant", Text:"历史回答".repeat(100)})),answer
	] };
	const owner = {
		State:{Settings:{AttachContext:true}, Sessions:[session]}, Session:session, Capture:{Snapshot:null}, Busy:true, TurnId:"turn",
		Models:[], Inline:{get_suggestion:()=>null}, Status:"正在回答", Activity:"正在回答", SkillStatus:"", CatalogError:"",
		can_capture_pdf_box:()=>false, draft_scope:()=>scope, DeltaTimer:null, refresh(){view.refresh();}
	};
	const view = new Sidebar.CodexView({},owner); view.contentEl=root; view.app={vault:{getName:()=>scope}};
	owner.app={workspace:{getLeavesOfType:()=>[{view}]}};
	const times = [], typing = [], median = v=>v.slice().sort((a,b)=>a-b)[Math.floor(v.length/2)];
	let controls=0, plans=0, paints=0;
	const instrument = (obj,key,count)=>{const fn=obj[key];obj[key]=function(...args){count();return fn.apply(this,args);};};
	try
	{
		await view.onOpen();
		for(let i=0;i<100 && !view.LastRendered;i++)await wait(20);
		await wait(200);
		const body=root.querySelector('[data-message-id="answer"] .codex-message-body');
		if(!body || body.textContent.trim()!==answer.Text) throw Error("initial live text missing");
		const snapshot = {Path:"synthetic.md",Kind:"选区",Mode:"编辑",Mapping:"源文本",CapturedAt:"fixed",Text:"数学样本".repeat(20000),SelectedText:"取任意向量",Truncated:false};
		view.accept_attachment(snapshot,scope,session.Id);
		await wait(150);
		for(let i=0;i<65;i++){
			view.Input.value+="新";const t=performance.now();view.Input.dispatchEvent(new Event("input"));
			if(i>=5)typing.push(performance.now()-t);
		}
		if(view.DraftStore.load().Text!==view.Input.value)throw Error("draft not saved immediately");
		instrument(view,"refresh_controls",()=>controls++);instrument(view,"message_plan",()=>plans++);
		const feed = text=>{
			answer.Text+=text;view.history_changed(session.Id,[answer.Id]);
			Sidebar.default.prototype.delta_refresh.call(owner,answer);
		};
		const list=view.MessagesElement;list.scrollTop=60;list.dispatchEvent(new Event("scroll"));
		for(let i=0;i<10;i++){
			const t=performance.now();const prior=body.textContent;
			for(let j=0;j<4;j++)feed("续");
			while(body.textContent===prior && performance.now()-t<500)await new Promise(requestAnimationFrame);
			if(body.textContent===prior)throw Error("no progress");
			times.push(performance.now()-t);await wait(150);
		}
		const steady={controls,plans,firstChangeMedianMs:median(times),typingMedianMs:median(typing),readingTop:list.scrollTop,exact:body.textContent===answer.Text};
		const oldPaint=window.RenderCalls; feed("设 $x=1$，由此得");
		await wait(250);
		const mathBlock=body.lastElementChild;
		for(let i=0;i<8;i++){feed("进一步推导");await wait(92);}
		await wait(200);
		paints=window.RenderCalls-oldPaint;
		const stableInline=mathBlock===body.lastElementChild && body.textContent===answer.Text;
		feed("最后一个增量");owner.Busy=false;owner.TurnId=null;answer.CompletionStatus="completed";answer.Text="终态已校正。";
		view.history_changed(session.Id,[answer.Id]);view.refresh();await wait(325);
		const terminal=root.querySelector('[data-message-id="answer"] .codex-message-body')?.textContent.trim()===answer.Text;
		return {...steady,paints,stableInline,terminal};
	}
	finally
	{
		clearTimeout(owner.DeltaTimer);await view.onClose();view.unload();
		if(view.DraftStore)localStorage.removeItem(view.DraftStore.Key);root.remove();
	}
};
