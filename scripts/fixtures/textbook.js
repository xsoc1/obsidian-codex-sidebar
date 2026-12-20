// The shell and PDF contents are test fixtures. Network, dialog, storage,
// navigation gates, search and reviews use the compiled production code.
window.testNetwork=async({Root,User,Answer,Session,View,Path,Width,wait,find})=>{
	const Scope="local:"+crypto.randomUUID(),Version=User.Reading.PdfVersion;
	const Pages=[45,17,4,9,10,18];
	User.Sources=Pages.map(Page=>({Id:"term-"+Page,Kind:"pdf",Purpose:"read",Host:"desktop-read",Path,PathExact:true,Page,
		Version,VersionKind:"pdf-bytes",Mapping:"PDF页图",ImageKind:"page",CapturedAt:"test",Truncated:false}));
	User.Reading={...User.Reading,Entries:Pages.map(Page=>({Kind:"pdf-image",Page,Outcome:"returned"}))};
	User.Context=Sidebar.position_snapshot(Path,"阅读",{Page:45,View:{Left:0,Top:.3,Right:1,Bottom:.62,Rotation:0,Point:{X:.71,Y:.45}}});
	User.Text="这一步用到了哪两个引理？";User.ContextLabel=Path+" · PDF 第 45 页 · 中部点选 · 仅位置";
	Answer.Text="由定义 1.3（PDF 第 4 页）得到引理 2.1（PDF 第 9 页）。由引理 2.1 和引理 2.2（PDF 第 10 页）得到定理 3.4（PDF 第 17 页），再由定理 3.4 推出式 (5.5)（PDF 第 45 页）。";
	View.refresh();await View.render_messages();await wait();
	const box=find(".codex-answer-network"),Closed=box&&!box.open;
	box.open=true;await wait();
	if(box.querySelector(".codex-basis-tree")) { box.querySelector(":scope > button").click();await wait(); }
	const Selector=box.querySelector("select"),Nodes=()=>[...box.querySelectorAll(".codex-network-item button")];
	const Before=Selector.value==="定理 3.4"&&Nodes().length===3;
	Nodes()[0].click();await wait();
	const Reversed=Selector.value==="引理 2.1"&&Nodes().length===2;
	Nodes().at(-1).click();await wait();
	const ReverseUse=Selector.value==="定理 3.4"&&Nodes().length===3;
	const Bound=box.scrollWidth<=box.clientWidth+1&&Root.scrollWidth<=Width+1;
	View.MessagesElement.scrollTop=View.MessagesElement.scrollHeight;
	window.testProtocol=async()=>{
		const nodes=[{id:"a",label:"定义 1.3",page:4},{id:"b",label:"引理 2.1",page:9},{id:"c",label:"引理 2.2",page:10},
			{id:"d",label:"定理 3.4",page:17,through:18,aliases:["最佳逼近"],terms:["正交投影"],symbols:[{symbol:"T(f)",meaning:"最佳逼近系数"}]},
			{id:"e",label:"式 (5.5)",page:45}];
		const edges=[{from:"a",to:"b",kind:"basis"},{from:"b",to:"d",kind:"condition"},{from:"c",to:"d",kind:"basis"},{from:"d",to:"e",kind:"application"}];
		Answer.Text="按定义 1.3，引理 2.1 保证配对正定。再用引理 2.2 的投影公式，就得到定理 3.4。代入数据，得到式 (5.5)。\n\n~~~codex-ui\n"+
			JSON.stringify({schemaVersion:1,plots:[],symbols:[],math:{nodes,edges}})+"\n~~~";
		View.refresh();await View.render_messages();await wait();
		const network=find(".codex-answer-network"),Track=find(".codex-object-track");
		network.open=true;Track.open=true;await wait();
		const Tree=network.querySelectorAll(".codex-basis-tree li").length===5;
		network.querySelector(":scope > button").click();await wait();
		View.MessagesElement.scrollTop=View.MessagesElement.scrollHeight;
		return {Tree,Grounded:network.querySelectorAll(".codex-network-item").length===3 && network.textContent.includes("最佳逼近"),
			Spans:Track.querySelector("button").textContent.includes("17–18"),NoJson:!!find(".codex-message-body pre[hidden]"),
			NoOverflow:Root.scrollWidth<=Width+1};
	};
	const Info={Scope,Path,Version,Pages:46},Doc={...Info,check(){},labels:async()=>[{Actual:45,Number:43}],
		outline:async()=>({has_bookmarks:true,outline:[{title:"第一章 线性空间",page:4,depth:0},{title:"第二章 投影",page:9,depth:0}]})};
	const DB=new Sidebar.BookStore();
	let Modal;
	const New=async()=>{
		Modal=new Sidebar.TextbookDialog({},{
			Scope,Path,Page:45,Store:DB,Reader:{open_lookup:async()=>Doc},Messages:Session.Messages,Current:()=>true
		},()=>{});
		Modal.open();await Modal.ready;await wait();
	};
	const one=s=>Modal.contentEl.querySelector(s),Click=async label=>{
		const B=[...Modal.contentEl.querySelectorAll("button")].find(X=>X.textContent===label);
		if(!B)throw Error("control missing: "+label+" "+one(".codex-book-status")?.textContent);
		B.click();await wait();
		for(let i=0;i<30&&Modal.contentEl.querySelector("[aria-busy=true]");i++)await wait();
	};
	window.openBook=async()=>{
		await New();await Click("读取目录");await Click("补录当前会话");
		const Saved=await DB.read(Info);
		const modal=Modal.modalEl;
		return {Loaded:Saved.Data.Locations.length===5&&Saved.Data.Links.length===4&&Saved.Data.Chapters.length===2,
			ModalFits:modal.scrollWidth<=modal.clientWidth+1&&modal.getBoundingClientRect().right<=Width+1};
	};
	window.verifyBook=async()=>{
		const Input=one(".codex-book-list input");
		Input.value="3.4";Input.dispatchEvent(new Event("input"));
		const Filter=Modal.contentEl.querySelectorAll(".codex-book-row").length===1;
		await Click("依赖");
		await Click("确认");
		const Saved=await DB.read(Info);
		return {Filtered:Filter,Reviewed:Saved.Data.Links.filter(E=>E.Confirmed).length===1,
			NetworkFit:Modal.contentEl.scrollWidth<=Modal.contentEl.clientWidth+1};
	};
	window.editConcept=async()=>{
		const Input=one(".codex-book-list input");
		Input.value="之前那个关于最佳逼近的结论";
		Input.dispatchEvent(new InputEvent("input",{isComposing:true}));
		const Ime=Modal.contentEl.querySelectorAll(".codex-book-row").length===7;
		Input.dispatchEvent(new CompositionEvent("compositionend"));
		const Only=Modal.contentEl.querySelectorAll(".codex-book-row").length===1 && one(".codex-book-row").textContent.includes("定理 3.4");
		await Click("检索词");
		const Fields=one(".codex-concept-edit").querySelectorAll("input");
		const Restored=Fields[0].value==="最佳逼近"&&Fields[2].value==="T(f)：最佳逼近系数";
		Fields[0].value+="；最优逼近";
		await Click("填入当前问法");
		const Personal=one(".codex-concept-edit textarea");
		const Filled=Personal.value===Input.value;
		Personal.value+="\n那份蓝色讲义里垂足的算式";
		return {Ime,Only,Filled,ConceptRestored:Restored,BoxFit:one(".codex-concept-edit").scrollWidth<=one(".codex-concept-edit").clientWidth+1};
	};
	window.saveConcept=async()=>{
		await Click("保存检索词");await Click("补录当前会话");
		Modal.close();DB.close();await New();
		const Field=one(".codex-book-list input");
		const match=s=>{
			Field.value=s;Field.dispatchEvent(new Event("input"));
			return Modal.contentEl.querySelectorAll(".codex-book-row").length===1 && one(".codex-book-row").textContent.includes("定理 3.4");
		};
		match("那份蓝色讲义里垂足的算式？");
		const Remembered=one(".codex-book-row")?.textContent.includes("已记住的问法");
		return {Remembered,Edited:match("最优逼近"),SymbolLookup:match("T(f)")};
	};
	window.finishBook=async()=>{
		one(".codex-book-management").open=true;await Click("暂停本书索引");const Paused=(await DB.read(Info)).Paused;
		Modal.close();DB.close();await New();
		await Click("依赖");
		const Restored=!!one(".codex-book-network")&&(await DB.read(Info)).Data.Links.some(E=>E.Confirmed);
		one(".codex-book-management").open=true;await Click("启用本书索引");
		await Click("页码");
		one(".codex-book-edit input[placeholder='如 43']").value="41";
		await Click("保存标记");
		const Calibrated=(await DB.read(Info)).Data.Calibrations.some(P=>P.Actual===45 && P.Number===41);
		one(".codex-book-management").open=true;await Click("清除本书索引");await Click("取消");const Kept=(await DB.read(Info)).Data.Links.length===4;
		await Click("清除本书索引");await Click("确认清除");
		const Empty=(await DB.read(Info)).Data;
		Modal.close();DB.close();
		return {Paused,Restored,Calibrated,Kept,Clear:!Empty.Links.length&&!Empty.Chapters.length&&!Empty.Locations.length&&!Empty.Calibrations.length&&Session.Messages.includes(Answer)};
	};
	return {NetworkClosed:Closed,Before,Reversed,ReverseUse,Bound};
};
