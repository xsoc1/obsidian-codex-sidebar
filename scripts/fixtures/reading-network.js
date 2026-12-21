// Actual dialogs, indexing, navigation and saved-answer replay. The browser
// SDK shell supplies deterministic page images and a two-file test vault.
window.openNetworkFixture=async()=>{
	const wait=async predicate=>{
		for(let i=0;i<160;i++){if(predicate())return;await new Promise(ok=>setTimeout(ok,20));}
		throw Error("network control did not settle: "+document.querySelector(".codex-book-status")?.textContent);
	};
	const A="几何/三次测量.pdf",B="统计/标定线.pdf",Scope="isolated-"+crypto.randomUUID();
	const files=new Map(),Books=[],Store=new Sidebar.BookStore(),reads=[];
	for(const Path of [A,B]){
		const bytes=new TextEncoder().encode("Original test "+Path);
		const file={path:Path,extension:"pdf",stat:{mtime:10,size:bytes.length},bytes};
		files.set(Path,file);
		const Version=await Sidebar.pdf_hash(bytes.buffer);
		const id={Scope,Path,Version,Pages:5,Stamp:"10:"+bytes.length};
		const item=Path===A ?
			{Label:"定理 3.1",Page:3,Through:4,Via:"answer",Concept:{aliases:["最佳逼近系数"],terms:["正交投影","误差平方最小"],symbols:[{symbol:"T(f)",meaning:"最佳逼近系数"}]}}:
			{Label:"命题 1.1",Page:1,Via:"answer",Concept:{aliases:["加权最小二乘"],terms:["拟合直线"],symbols:[{symbol:"a₀",meaning:"最佳斜率"}]}};
		await Store.merge(await Store.read(id),{Locations:[item]});
		Books.push(id);
	}
	const app={vault:{getFileByPath:P=>files.get(P),readBinary:async F=>{reads.push(F.path);return F.bytes.slice().buffer;}}};
	window.previewPdf={getDocument:({data})=>{
		const Left=new TextDecoder().decode(data).includes("三次测量");
		return {promise:Promise.resolve({numPages:5,getPage:async()=>({
			getViewport:({scale})=>({width:400*scale,height:350*scale}),
			render:({canvasContext:g})=>({promise:(async()=>{
				const {width:w,height:h}=g.canvas;
				if(window.originalPages){
					const img=new Image();img.src=window.originalPages[Left?0:1];await img.decode();
					g.drawImage(img,0,0,w,h);return;
				}
				g.fillStyle="white";g.fillRect(0,0,w,h);
				g.fillStyle=Left?"#1e5266":"#6c3e28";g.font="40px sans-serif";
				g.fillText(Left?"定理 3.1    最佳逼近系数":"命题 1.1    加权最小二乘",50,100);
				g.fillRect(50,135,w-100,2);g.font="36px serif";
				g.fillText(Left?"T(f) = B(f, q) / B(q, q)":"a₀ = ∑ wᵢ xᵢ yᵢ / ∑ wᵢ xᵢ²",96,300);
			})()})
		})}),destroy:async()=>{}};
	}};
	let D;
	const one=s=>D.contentEl.querySelector(s),click=label=>{
		const control=[...D.contentEl.querySelectorAll("button")].find(e=>e.textContent===label&&!e.disabled);
		if(!control)throw Error("control missing: "+label);
		control.click();
	};
	const open=async()=>{
		D=new Sidebar.TextbookDialog(app,{Path:A,Page:3,Scope,Store,Reader:{open_lookup:async()=>({...Books[0],check(){}})},Messages:[],Current:()=>true},()=>{});
		D.open();await D.ready;click("跨书");await wait(()=>one(".codex-shelf-results"));
	};
	const fits=()=>D.contentEl.scrollWidth<=D.contentEl.clientWidth+1&&D.modalEl.getBoundingClientRect().right<=innerWidth+1;
	await open();
	window.networkFixture={
		async reopen(){D.close();Store.close();await open();},
		async inspect(){return {reads:reads.length,edges:(await Store.directory(Scope)).Edges.length,fits:fits()};},
		async chain(){
			D.close();
			const Names=["压缩原理.pdf","迭代估计.pdf","非扩张映射.pdf"],Vars=["k","q","r"];
			const Items=[];
			for(const [i,Path] of Names.entries()){
				const bytes=new TextEncoder().encode("Original theorem "+Path);
				files.set(Path,{path:Path,extension:"pdf",stat:{mtime:10,size:bytes.length},bytes});
				const id={Scope,Path,Version:await Sidebar.pdf_hash(bytes.buffer),Pages:5,Stamp:"10:"+bytes.length};
				const symbol=Vars[i];
				const L=await Store.merge(await Store.read(id),{Locations:[{
					Label:"引理 "+(i+1)+".1",Page:i+1,Via:"user",Concept:{aliases:["距离估计"],symbols:[{symbol,meaning:"距离上界中的常数"}]}
				}]});
				const S=i!==0?await Store.update(L,R=>{R.Locations[0].Criteria={Requires:["空间完备","0≤"+symbol+"≤1"]};}):L;
				const item=S.Data.Locations[0];
				Items.push({...item,Volume:{...id,Generation:S.Generation},Notations:item.Concept.symbols});
			}
			for(let i=0;i<2;i++)await Store.relate(Items[i],Items[i+1],{Kind:"notation",LeftSymbol:Vars[i],RightSymbol:Vars[i+1]},()=>{});
			const First=Items[0].Volume;
			D=new Sidebar.TextbookDialog(app,{Path:First.Path,Page:1,Scope,Store,Reader:{open_lookup:async()=>({...First,check(){}})},Messages:[],Current:()=>true},()=>{});
			D.open();await D.ready;click("跨书");await wait(()=>one(".codex-shelf-routes"));
			click("核对条件");one(".codex-criteria-form textarea").value="空间完备\n0≤k<1";click("确认保存");
			await wait(()=>one(".codex-shelf-routes"));
			one(".codex-shelf-routes").open=true;
			one(".codex-shelf-routes button").click();await wait(()=>one(".codex-path-list"));
			return {three:one(".codex-path-list").children.length===3,aligned:one(".codex-path-symbols").textContent==="k ↔ q ↔ r",
				strict:one(".codex-comparison summary").textContent.includes("左侧条件更严"),fits:fits()};
		},
		close(){D.close();Store.close();},
		async compare(){
			const input=one('.codex-shelf input[type=search]');
			input.value="使偏差平方最小的参数";input.dispatchEvent(new Event("input"));
			if(!one(".codex-shelf-results")?.textContent.includes(B)) throw Error("cross-book semantic match missing");
			click("对照");
			await wait(()=>one(".codex-shelf-pair")&&one(".codex-shelf-tools [role=status]")?.textContent.includes("放大"));
			if(!one(".codex-shelf .mod-cta").disabled)throw Error("classification must be explicit");
			const select=one(".codex-shelf-pair + .codex-shelf-tools select");
			select.value="notation";select.dispatchEvent(new Event("change"));
			if(one(".codex-shelf .mod-cta").disabled)throw Error("missing verified comparison");
			return {twoPages:reads.join(",")===[A,B].join(","),choices:D.contentEl.querySelectorAll(".codex-shelf-side select:not([hidden])").length===2,compareFits:fits()};
		},
		async save(){
			click("确认关联");await wait(()=>one(".is-linked"));
			D.close();Store.close();await open();
			const persisted=one(".is-linked")?.textContent.includes("T(f) ↔ a₀");
			click("以此为中心");
			return {persisted,peerFits:fits(),reversed:one(".is-linked").textContent.includes("a₀ ↔ T(f)")&&one(".codex-shelf-path").textContent===B};
		},
		async undo(){
			one(".is-linked > button").click();
			await wait(()=>one(".codex-shelf-pair + .codex-shelf-tools button:not(:disabled)"));
			click("撤销关联");await wait(()=>one(".codex-shelf-results"));
			const removed=(await Store.directory(Scope)).Edges.length===0;
			click("回本书");click("对照");
			const select=one(".codex-shelf-pair + .codex-shelf-tools select");
			select.value="concept";select.dispatchEvent(new Event("change"));
			await wait(()=>one(".codex-shelf .mod-cta:not(:disabled)"));
			files.get(B).stat.mtime++;click("确认关联");
			await wait(()=>one(".codex-book-status")?.textContent.includes("变化"));
			const stale=(await Store.directory(Scope)).Edges.length===0;
			D.close();Store.close();
			return {removed,stale};
		}
	};
	return {indexOnly:reads.length===0,suggestion:one(".codex-shelf-results").textContent.includes(B),
		candidateOnly:!(await Store.directory(Scope)).Edges.length,listFits:fits()};
};

window.legacyAnswer=async({Root,User,Answer,Session,View,Owner,Width,wait,find})=>{
	const File="统计/标定线.pdf",Version="b".repeat(64);
	User.Text="核对：已知 k=1，故 0≤k<1 成立吗？";
	User.ContextLabel=File+" · 第 5 页";
	User.Context=Sidebar.position_snapshot(File,"阅读",{Page:5});
	User.Sources=[4,5].map(Page=>({Kind:"pdf",Host:"desktop-read",Id:"review-"+Page,Path:File,Version,CapturedAt:"test",
		VersionKind:"pdf-bytes",Purpose:"read",Page,ImageKind:"page",PathExact:true,Truncated:false}));
	User.Reading={schemaVersion:1,Mode:"local",PdfVersion:Version,Entries:[4,5].map(Page=>({Kind:"pdf-image",Page,Outcome:"returned"}))};
	Session.Title="标定线 · 临界步长";Owner.Capture.Snapshot=null;Owner.Capture.reading_path=()=>File;
	const requires=["非空完备度量空间","映射为自映射","0≤k<1"];
	const math={nodes:[{id:"p",label:"定理 3.1",aliases:["压缩映射原理"],page:4,requires},{id:"e",label:"例 3.2",page:5}],
		edges:[{from:"p",to:"e",kind:"application",checks:requires.map((condition,i)=>({condition,status:"met",fact:["实数轴满足条件","像仍是实数","k=1"][i],by:"e"}))}]};
	Answer.Text="例 3.2 中，步长取临界值时，两点间的距离没有缩短。定理 3.1 要求严格压缩，不能由它推出迭代收敛。\n\n~~~codex-ui\n"+JSON.stringify({schemaVersion:1,plots:[],symbols:[],math})+"\n~~~";
	View.refresh();await View.render_messages();await wait();
	const body=find(".codex-assistant .codex-message-body");
	const anchors=body.querySelectorAll(".codex-math-anchor").length;
	const report={
		prose:body.textContent.includes("两点间的距离没有缩短") && !body.innerText.includes("schemaVersion"),
		anchors:anchors===2,isolated:!find(".codex-answer-network"),
		noLocalVerdict:!find(".codex-audit,.codex-reader-verdict")
	};
	const draft=View.Input.value;
	User.Text="请检查这一步。";
	Answer.Text="先将两边同乘正数。\n\n> [!example]- 核验推导\n> 已知：$0<t<1$\n> 目标：$t²<t$\n> 1. $1-t>0$";
	View.refresh();await View.render_messages();await wait();
	const message=find(".codex-assistant .codex-message-body");
	report.readable=message.textContent.includes("1-t>0")&&!find(".codex-proof-entry");
	const selection=window.getSelection(),range=document.createRange();
	range.selectNodeContents(message.querySelector("p"));
	selection.removeAllRanges();selection.addRange(range);document.dispatchEvent(new Event("selectionchange"));await wait();
	const actions=find(".codex-explanation-actions");
	report.followups=!actions.hidden && actions.textContent.includes("展开这一步") && !actions.textContent.includes("核验推导");
	selection.removeAllRanges();
	const prompts=[];
	Owner.ask_selection=P=>prompts.push(P);
	if(find(".codex-context-popover").hidden) { find(".codex-context-trigger").click(); }
	await wait();
	const buttons=Array.from(Root.querySelectorAll(".codex-context-questions button"));
	report.shortcuts=buttons.map(b=>b.textContent).join(",")==="解释选区,检查证明";
	buttons.find(b=>b.textContent==="检查证明").click();await wait();
	report.aiProof=prompts.length===1&&prompts[0].includes("检查选中的证明")&&View.Input.value===draft;
	report.fits=Root.scrollWidth<=Width+1;
	return report;
};
