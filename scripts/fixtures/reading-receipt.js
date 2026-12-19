// Compiled view + actual storage clients in Chrome, using original data only.
// Only the SDK modal shell and PDF.js are simulated. The range resolver,
// version check, page picker, canvas lifecycle and opening action are real.
const hostRequire=window.require;
window.require=Name=>{
	const SDK=hostRequire(Name);
	if(Name!=="obsidian") { return SDK; }
	return {...SDK,loadPdfJs:async()=>window.previewPdf,Modal:class {
		constructor(){
			this.container=document.body.createDiv({cls:"modal-container"});
			this.container.createDiv({cls:"modal-bg"});
			this.modalEl=this.container.createDiv({cls:"modal"});
			this.title=this.modalEl.createDiv({cls:"modal-title"});
			this.contentEl=this.modalEl.createDiv({cls:"modal-content"});
		}
		setTitle(t){this.title.setText(t);}
		open(){this.ready=this.onOpen();}
		close(){this.onClose();this.container.remove();}
	}};
};

window.reading_case=async function(Width)
{
	const Root=document.body.createDiv();Root.style.cssText="width:"+Width+"px;height:720px";Root.id="reading-fixture";
	const Scope=crypto.randomUUID(), Path="示例/特征线.pdf", Version="a".repeat(64);
	const Context=Sidebar.position_snapshot(Path,"阅读",{Page:2});
	const User={Id:"original",Role:"user",Text:"这一步为什么沿直线积分？",TurnId:"t",Context,ContextLabel:Path+" · 第 2 页 · 仅位置",
		Reading:{schemaVersion:1,Mode:"local",PdfVersion:Version,Entries:[{Kind:"pdf-text",Outcome:"empty",Page:2}]}};
	const Answer={Id:"answer",Role:"assistant",Text:"沿着速度为 3 的直线移动，复合函数的导数正好是方程左边。要确认原式的系数，还需要核对第 2 页的公式。",CompletionStatus:"completed",TurnId:"t"};
	const Session={Id:"live",Title:"特征线与输运方程",Messages:[User,Answer]};
	const Cold={Id:"cold",Title:"热方程",Messages:[],StoredPages:[{Count:5}]};
	const Old=Array.from({length:336},(_,i)=>({Id:"old-"+i,Title:"旧笔记 "+i,Messages:[]}));
	const Shelf=new Sidebar.SessionShelf(localStorage,Scope+":shelf");
	const Links=[{Path:"课件/检索目标.md",SessionId:"old-45"}];
	new Sidebar.ComposerDraftStore(localStorage,Scope,"old-6").save("练习草稿",{Quote:null,Context:null},0);
	let sent=0,requests=0,Selected="",release;
	const Captured={...Context,ReadingPage:undefined,Kind:"当前位置",Mapping:"PDF页图",Version,Text:"",SelectedText:"",
		Pdf:{schemaVersion:1,ReadOnly:true,PageCount:3,Pages:[{Number:2,TextLayer:false,Image:{Id:"a".repeat(64),Width:1224,Height:1584,Bytes:100}}]}};
	const Owner={Session,NoteSessions:{Shelf,Data:{Links},Path,flush(){}},
		State:{Sessions:[...Old,Cold,Session],Settings:{AttachContext:true,AutoCapture:true,EditScope:"captured",Model:"fixture",Effort:"",ShowUsage:false,Completion:false}},
		ConnectionState:{Label:"已连接",Request:"空闲",Tools:"可按需补读",Tone:"ready"},
		Capture:{Snapshot:null,reading_path:()=>Path,draft_page:async(p,n,v)=>{
			if(p!==Path||n!==2||v!==Version) { throw Error("wrong draft anchor"); }
			requests++;return new Promise(R=>{release=()=>R(Captured);});
		}},
		Models:[],Inline:{get_suggestion:()=>null},Busy:false,Status:"已连接",SkillStatus:"fixture",
		draft_scope:()=>Scope,persist:async()=>{},refresh:()=>View.refresh(),can_capture_pdf_box:()=>true,
		connection_choices:()=>[{Id:"local",Label:"本机 Codex",Active:true}],connection_label:()=>"本机 Codex · 文字 / 图片",
		choose_session:async x=>{Selected=x;},send_chat:async()=>{sent++;return false;}};
	const View=new Sidebar.CodexView({},Owner);View.contentEl=Root;View.app={vault:{getName:()=>Scope}};
	await View.onOpen();await View.render_messages();
	const wait=()=>new Promise(r=>setTimeout(r,45));
	const find=s=>Root.querySelector(s), Nav=find(".codex-navigation"), Report={};
	Nav.open=true;await wait();
	const Picker=View.Picker, Sel=Picker.Select, Search=Picker.Search;
	Report.NoEmpty=Sel.options.length===3 && Array.from(Sel.options).some(o=>o.value==="old-6"&&o.text.startsWith("草稿"));
	Picker.ShowEmpty.click();Report.AllRecoverable=Sel.options.length===338;Picker.ShowEmpty.click();
	Search.value="检索目标";Search.dispatchEvent(new Event("input"));
	Search.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true}));
	Report.IME=Selected==="";
	Search.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await wait();
	Report.MatchPath=Selected==="old-45";
	Picker.Pin.click();
	Report.Pinned=Sel.options[0].value==="live"&&Sel.options[0].text.startsWith("★") &&
		new Sidebar.SessionShelf(localStorage,Scope+":shelf").Data.Pinned[0]==="live";
	Report.Health=find(".codex-connection-light").textContent==="已连接"&&find(".codex-connection-health").textContent.includes("请求：空闲");
	Report.NavFits=Root.scrollWidth<=Width+1 && Nav.scrollWidth<=Nav.clientWidth+1;
	const Log=()=>find(".codex-answer-sources");
	Report.DefaultClosed=!Log().open&&Log().querySelector("summary").textContent.includes("无文字层");
	window.reading_test={Root,View,Report,
		open:async()=>{
			Nav.open=false;Log().open=true;await wait();
			View.MessagesElement.scrollTop=View.MessagesElement.scrollHeight;
			Report.Fit=Root.scrollWidth<=Width+1 && find(".codex-reading-log").scrollWidth<=Width+1;
		},
		attach:async()=>{
			const B=()=>find(".codex-reading-log button");
			const Input=View.Input;
			Input.value="请按原来的符号";Input.dispatchEvent(new Event("input"));
			B().click();B().click();
			Owner.Capture.Snapshot={...Captured,Kind:"选区",Path:"另外一份.pdf"};
			release();await wait();
			Report.NewSelectionKept=requests===1&&View.current_material().Context?.Path==="另外一份.pdf";
			Owner.Capture.Snapshot=null;B().click();
			Owner.Session=Cold;release();await wait();
			Report.SwitchSafe=requests===2&&!View.Attachment;
			Owner.Session=Session;B().click();
			Input.value+="继续";Input.dispatchEvent(new Event("input"));release();await wait();
			const Saved=View.DraftStore.load();
			Report.OnlyDraft=sent===0 && requests===3 && Saved.Text==="请按原来的符号继续"&&Saved.Context?.Version===Version&&
				Saved.Context?.Pdf.Pages[0].Number===2 && View.current_material().Context?.Path===Path;
			Report.PanelClosed=find(".codex-context-popover").hidden && View.ComposePanel.Details.open;
			return Report;
		},
		links:async()=>{
			const Ref={Id:"source-one",Kind:"pdf",Purpose:"read",Host:"desktop-read",Path,PathExact:true,Page:1,
				Version,VersionKind:"pdf-bytes",Mapping:"PDF文本层",Truncated:false,CapturedAt:"2026-01-01T00:00:00Z"};
			const Opened=[];View.LinkPreview.source=(Source)=>Opened.push(Source.Id);
			User.Sources=[Ref];
			User.Reading={...User.Reading,Entries:[...User.Reading.Entries,{Kind:"pdf-text",Outcome:"returned",Page:1}]};
			Answer.Text="PDF 第 1 页给出了方程。沿直线求导，用链式法则就能得到被积函数。PDF 第 2 页没有文字层。";
			View.refresh();await View.render_messages();await wait();
			const Links=Root.querySelectorAll(".codex-read-page-link");
			const Link=Links[0];
			Report.VerifiedOnly=Links.length===1&&Link.textContent==="PDF 第 1 页"&&Link.parentElement.textContent===Answer.Text;
			if(Link)
			{
				const S=window.getSelection();S.selectAllChildren(Link);Link.click();
				Report.Selectable=Opened.length===0&&S.toString()==="PDF 第 1 页";S.removeAllRanges();
				Link.click();Link.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));
				Report.Preview=Opened.join(",")==="source-one,source-one"&&Link.getAttribute("aria-haspopup")==="dialog";
			}
			Log().open=true;await wait();
			return Report;
		},
		scans:async()=>{
			const Pages=[4,3,2,1];
			const Opened=[];View.LinkPreview.source=Ref=>Opened.push(Ref.Page);
			User.Sources=Pages.map(Page=>({Id:"scan-"+Page,Kind:"pdf",Purpose:"read",Host:"desktop-read",Path,PathExact:true,Page,
				Version,VersionKind:"pdf-bytes",Mapping:"PDF页图",ImageKind:"page",Truncated:false,CapturedAt:"2026-01-01T00:00:00Z"}));
			User.Reading={...User.Reading,Entries:[User.Reading.Entries[0],
				{Kind:"pdf-search",Outcome:"returned",Outline:true},
				{Kind:"pdf-search",Outcome:"miss",Empty:Array.from({length:32},(_,I)=>I+1),More:true},
				...Pages.map(Page=>({Kind:"pdf-image",Outcome:"returned",Page}))]};
			Answer.Text="从 PDF 第 4 页的终点沿特征线回到初始线。方程见 PDF 第 3 页，速度见 PDF 第 2 页，初值见 PDF 第 1 页。没有用到 PDF 第 5 页。";
			View.refresh();await View.render_messages();
			Log().open=false;await wait();
			const Summary=Log().querySelector("summary");
			const Anchors=Array.from(Root.querySelectorAll(".codex-read-page-link"));
			for(const Link of Anchors) { Link.click(); }
			return {MultiPreview:Opened.join(",")==="4,3,2,1",PageLabelsFit:Anchors.every(A=>A.getClientRects().length===1),
				MultiSummary:Summary.textContent.includes("4 页")&&
				Summary.scrollWidth<=Summary.clientWidth+1&&Root.scrollWidth<=Width+1,NoRepeat:!find(".codex-reading-log button")};
		},
		directory:async()=>{
			Log().open=true;await wait();
			View.MessagesElement.scrollTop=View.MessagesElement.scrollHeight;
			const Panel=find(".codex-reading-log");
			return {DirectoryOnly:Panel.textContent.includes("PDF 目录（仅定位）"),
				PartialBatch:Panel.textContent.includes("本批检索未命中")&&Panel.textContent.includes("32 页无文字层"),
				DirectoryFit:Panel.scrollWidth<=Panel.clientWidth+1 && Root.scrollWidth<=Width+1};
		},
		range:async()=>{
			Log().open=false;
			const bytes=new TextEncoder().encode("original six-page scan");
			const digest=await crypto.subtle.digest("SHA-256",bytes);
			const Version=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
			User.Sources=User.Sources.map(S=>({...S,Version}));
			User.Reading={...User.Reading,PdfVersion:Version};
			Answer.Text="根据 PDF 第 1–3 页的条件，回到 PDF 第 4 页。PDF 第 1-3 页是重复引用。PDF 第 2–5 页没有完整依据。";
			const file={path:Path,basename:"特征线",extension:"pdf",stat:{size:bytes.length,mtime:1}};
			const draws=[],opens=[];let reads=0,closed=0,changed=false;
			window.previewPdf={getDocument:()=>({destroy:async()=>{closed++;},promise:Promise.resolve({
				numPages:6,getPage:async n=>({getViewport:()=>({width:440,height:240}),render:({canvasContext:c})=>({
					promise:wait().then(()=>{
						draws.push(n);c.fillStyle="white";c.fillRect(0,0,440,240);c.fillStyle="#171717";
						c.font="20px sans-serif";c.fillText(["初始分布","速度","带源项的输运方程"][n-1],30,60);
						c.font="24px serif";c.fillText(["g(y) = 3y² − 7y + 11","a(t) = 4t − 3","uₜ + a(t)uₓ = 5t² − 4"][n-1],60,140);
					})
				})})
			})})};
			const Preview=View.LinkPreview;
			delete Preview.source;
			Preview.AppValue={vault:{getFileByPath:p=>p===Path?file:null,readBinary:async()=>{
				reads++;return changed?new ArrayBuffer(bytes.length):bytes.slice().buffer;
			}},workspace:{openLinkText:async p=>opens.push(p)}};
			View.refresh();await View.render_messages();await wait();
			const Anchors=Array.from(Root.querySelectorAll(".codex-read-page-link")),A=Anchors[0];
			const Qualified=Anchors.length===2&&A.textContent==="PDF 第 1–3 页"&&A.parentElement.textContent===Answer.Text;
			A.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await Preview.Active.ready;
			const D=Preview.Active.contentEl,Picker=D.querySelector("select"),Canvas=D.querySelector("canvas");
			const change=n=>{Picker.selectedIndex=n-1;Picker.dispatchEvent(new Event("change"));};
			change(2);change(3);
			for(let i=0;i<12&&D.querySelector("[aria-busy]");i++) { await wait(); }
			const Selected=Picker.options.length===3&&Picker.selectedIndex===2&&!Canvas.style.visibility&&
				Canvas.getAttribute("aria-label")==="PDF 第 3 页"&&draws.join()==="1,2,3"&&reads===1&&!opens.length;
			const Fits=D.scrollWidth<=D.clientWidth+1&&!Picker.hasAttribute("aria-label")&&Picker.labels.length===1;
			window.finishRange=async()=>{
				D.querySelector(".mod-cta").click();await wait();
				const Exact=opens.join()===Path+"#page=3"&&closed===1&&document.activeElement!==A;
				changed=true;A.click();await Preview.Active.ready;
				const Stale=Preview.Active.contentEl.textContent.includes("版本已变化")&&draws.length===3;
				Preview.close();await wait();
				return {Exact,Stale,Restored:document.activeElement===A};
			};
			return {Qualified,Selected,Fits};
		},
		interrupt:async()=>{
			User.CompletionStatus="interrupted";Session.Messages=[User];View.refresh();await View.render_messages();await wait();
			return {KeepInterrupted:!!find(".codex-user .codex-reading-log") && !find(".codex-assistant")};
		}
	};
};
