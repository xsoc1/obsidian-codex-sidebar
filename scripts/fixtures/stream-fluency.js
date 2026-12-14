// Synthetic turn; no real notes, network, disk history or credentials.
window.measure_stream = async (edit=false) =>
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
	if(edit){
		const before=("## 例题\n\n设 $f(x)=x^2$。\n\n".repeat(4100)).slice(0,85000);
		const task={Id:"edit",Action:"edit",Request:"更正此处",Source:{Path:"original.md"},EditMode:"ai"};
		session.Messages.splice(-1,0,{Id:"question",Role:"user",Text:task.Request,TurnId:"turn",Task:task});
		owner.Edits={can_retry:()=>false,Store:{Data:{Records:[{Spec:{...task,Target:{Before:before,Path:"original.md",Range:{From:70000,To:70080}}},Status:"pending"}],Writes:[]}}};
		answer.Text='{"schemaVersion":1,"rationale":"';
	}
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
		if(edit){
			if(!body){await view.render_messages();throw Error("no pending edit");}
			const list=view.MessagesElement;list.scrollTop=60;list.dispatchEvent(new Event("scroll"));
			let cards=0;
			const paint=view.render_card;
			view.render_card=function(...a){if(a[0].Id==="answer")cards++;return paint.apply(this,a);};
			instrument(view,"message_plan",()=>plans++);
			for(let i=0;i<32;i++){
				answer.Text+="请保留符号";view.history_changed(session.Id,[answer.Id]);
				Sidebar.default.prototype.delta_refresh.call(owner,answer);
				await wait(32);
			}
			await wait(100);
			const steady={plans,cards,stable:body.isConnected,top:list.scrollTop,rawExposed:body.textContent.includes("schemaVersion")};
			answer.Text='{"status":"no-change"}';owner.Busy=false;owner.TurnId=null;answer.CompletionStatus="completed";
			const record=owner.Edits.Store.Data.Records[0];
			owner.Edits.Store.Data={Records:[{...record,Status:"complete",Output:{status:"no-change",rationale:"无需改动"}}],Writes:[]};
			view.history_changed(session.Id,[answer.Id]);view.refresh();await wait(320);
			const final=root.querySelector('[data-message-id="answer"] .codex-message-body');
			return {...steady,terminal:final.textContent.includes("本轮无需写入")&&final.textContent.includes(answer.Text)};
		}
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
		owner.State.ActiveId=session.Id; owner.State.Settings.ShowUsage=true;
		owner.UsageThread=new WeakMap();owner.thread_session=()=>session;owner.state_target=()=>({});owner.persist_background=()=>{};
		const t0=performance.now();
		for(let i=1;i<=100;i++)
		{
			Sidebar.default.prototype.handle_message.call(owner,{method:"thread/tokenUsage/updated",params:{
				threadId:"thread",tokenUsage:{last:{totalTokens:i},total:{totalTokens:i},modelContextWindow:200}
			}});
		}
		const burst=performance.now()-t0;
		await wait(200);
		if(!view.UsageElement.textContent.includes("50.0%"))throw Error("usage not updated");
		steady.usage={burstMs:burst,controls:controls-steady.controls,plans:plans-steady.plans};
		owner.Status="新状态";owner.Activity="回答中";feed("状态更新");
		await wait(200);
		if(!view.StatusElement.textContent.includes("新状态")||body.textContent!==answer.Text)throw Error("status or live card stale");
		steady.statusControls=controls-steady.controls-steady.usage.controls;
		const oldPaint=window.RenderCalls;
		feed("设 $x");await wait(145);feed("^2");await wait(55);
		const held=!body.textContent.includes("$x") && window.RenderCalls===oldPaint;
		feed("=1$，由此得");
		await wait(250);
		const mathBlock=body.lastElementChild;
		for(let i=0;i<8;i++){feed("进一步推导");await wait(92);}
		await wait(200);
		paints=window.RenderCalls-oldPaint;
		const stableInline=mathBlock===body.lastElementChild && body.textContent===answer.Text;
		const priorDisplay=window.RenderCalls;
		feed("\n\n$$\ny");await wait(70);const placeholder=body.lastElementChild;
		feed("=x^2");await wait(70);
		const pendingDisplay=placeholder===body.lastElementChild && window.RenderCalls===priorDisplay;
		feed("\n$$");await wait(180);
		const atomic=held && pendingDisplay && window.RenderCalls===priorDisplay+1 && body.lastElementChild.textContent.includes("y=x^2");
		feed("最后一个增量");owner.Busy=false;owner.TurnId=null;answer.CompletionStatus="completed";answer.Text="终态已校正。";
		view.history_changed(session.Id,[answer.Id]);view.refresh();await wait(325);
		const terminal=root.querySelector('[data-message-id="answer"] .codex-message-body')?.textContent.trim()===answer.Text;
		return {...steady,paints,stableInline,atomic,terminal,idleTimer:!!view.ActivityTimer};
	}
	finally
	{
		clearTimeout(owner.DeltaTimer);await view.onClose();view.unload();
		if(view.DraftStore)localStorage.removeItem(view.DraftStore.Key);root.remove();
	}
};
