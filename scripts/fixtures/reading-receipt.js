// Compiled view + actual storage clients in Chrome, using original data only.
// Only the SDK modal shell and PDF.js are simulated. The range resolver,
// version check, page picker, canvas lifecycle and opening action are real.
const hostRequire=window.require;
window.require=Name=>{
	const SDK=hostRequire(Name);
	if(Name!=="obsidian") { return SDK; }
	return {...SDK,loadPdfJs:async()=>window.previewPdf,Modal:class {
		constructor(app){
			this.app=app;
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
		State:{Sessions:[...Old,Cold,Session],Settings:{AttachContext:true,AutoCapture:true,EditScope:"captured",Model:"gpt-6.3-astra",Effort:"high",ShowUsage:false,Completion:false}},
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
	let Dialog;
	Owner.open_check=(Goal="",Given="")=>{
		Dialog=new Sidebar.CheckDialog(View.app,Goal,Given,()=>{Dialog=null;});Dialog.open();
	};
	Owner.open_proof=(Body="",Origin="推导内容")=>{
		Dialog=new Sidebar.ProofDialog(View.app,Body,Origin,()=>{Dialog=null;});Dialog.open();
	};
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
		spot:async()=>{
			Nav.open=false;
			Owner.Capture.Spot={selected:63,clear(){this.selected=null;}};
			Owner.Capture.reading_position=()=>Sidebar.position_snapshot(Path,"阅读",{Page:63,
				View:{Left:.05,Top:.45,Right:1,Bottom:1,Rotation:0,Point:Owner.Capture.Spot.selected?{X:.64,Y:.8}:undefined}});
			View.refresh();await wait();
			const B=find(".codex-context-trigger"),Closed=find(".codex-context-popover").hidden;
			B.click();await wait();
			const Pin=find(".codex-spot-point");
			return {SpotClosed:Closed,SpotMatch:B.textContent.includes("已点选")&&find(".codex-spot")?.textContent.includes("第 63 页 · 下部点选")&&
				!!Pin&&Pin.style.left==="64%"&&Pin.style.top==="80%"&&Root.scrollWidth<=Width+1};
		},
		open:async()=>{
			const Clear=Array.from(Root.querySelectorAll("button")).find(E=>E.textContent==="清除点选");
			Clear.click();await wait();
			Report.PositionRestored=!find(".codex-spot-point")&&find(".codex-context-trigger").textContent.includes("仅位置");
			View.ContextPanel.hide();
			delete Owner.Capture.Spot;delete Owner.Capture.reading_position;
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
		chapter:async()=>{
			const bytes=new TextEncoder().encode("cross-chapter fixture");
			const digest=await crypto.subtle.digest("SHA-256",bytes);
			const V=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
			const file={path:Path,basename:"特征线",extension:"pdf",stat:{size:bytes.length,mtime:1}};
			const drawn=[],opened=[];let reads=0,changed=false;
			const Preview=View.LinkPreview;
			Preview.AppValue={vault:{getFileByPath:p=>p===Path?file:null,readBinary:async()=>{
				reads++;return changed?new ArrayBuffer(bytes.length):bytes.slice().buffer;
			}},workspace:{openLinkText:async p=>opened.push(p)}};
			window.previewPdf={getDocument:()=>({destroy:async()=>{},promise:Promise.resolve({numPages:96,getPage:async n=>({
				getViewport:({scale})=>({width:400*scale,height:500*scale}),render:({canvasContext:c,transform})=>({
					promise:wait().then(()=>{
						drawn.push([n,!!transform]);c.fillStyle="#fcfaf6";c.fillRect(0,0,c.canvas.width,c.canvas.height);
						c.scale(2,2);c.fillStyle="#264f61";c.font="21px sans-serif";
						c.fillText(({74:"式 (7.1)",20:"定理 2.4　平移与求导",6:"定义 1.2　线性泛函"})[n],30,40);
						c.fillStyle="#171717";c.font="24px serif";
						c.fillText(({74:"f(x) = x³ − 4x² + 7x + 11",20:"T(f) = Λ(f′)",6:"Λ(f) = 2f(−1) − 3f(2) + 5f′(0)"})[n],35,90);
					})
				})
			})})})};
			const region={X:0,Y:.57,Width:1,Height:.21,Rotation:0,Scale:2,PageWidth:400,PageHeight:500};
			const Pages=[74,20,6];
			User.Sources=Pages.map(Page=>({Id:"chapter-"+Page,Kind:"pdf",Purpose:"read",Host:"desktop-read",Path,PathExact:true,Page,
				Version:V,VersionKind:"pdf-bytes",Mapping:"PDF页图",CapturedAt:"2026-01-01T00:00:00Z",Truncated:Page===74,
				...(Page===74?{ImageKind:"region",Region:region}:{ImageKind:"page"})}));
			User.Context=Sidebar.position_snapshot(Path,"阅读",{Page:74,View:{Left:0,Right:1,Top:.45,Bottom:1,Rotation:0,Point:{X:.4,Y:.675}}});
			User.ContextLabel=Path+" · PDF 第 74 页 · 下部点选 · 仅位置";
			User.Reading={...User.Reading,PdfVersion:V,Entries:Pages.map(Page=>({Kind:"pdf-image",Outcome:"returned",Page,Partial:Page===74}))};
			User.Text="这里为什么要用二阶导数？";User.OperationId="op";User.CompletionStatus="completed";
			Owner.operation_state=()=>({Status:"completed"});
			User.InputLedger={IncludedMessageIds:[],OmittedMessageIds:Array.from({length:160},(_,i)=>"o"+i),
				OmittedMessageCount:160,MaterialLabels:[],ActualUtf8Bytes:2200,Utf8Budget:64000,ReportedModelWindow:null};
			Answer.Text="定理 2.4 先对函数求导。把导函数代入定义 1.2，原来的一阶导数就变成了二阶导数。\n\n依据：定义 1.2（PDF 第 6 页） → 定理 2.4（PDF 第 20 页） → 式 (7.1)（PDF 第 74 页）";
			View.refresh();await View.render_messages();await wait();
			const Ledger=find(".codex-input-ledger"), A=Array.from(Root.querySelectorAll(".codex-math-anchor"));
			const Empty=Ledger&&!Ledger.open&&!Ledger.querySelector(".codex-ledger-material")&&Ledger.querySelector("summary").textContent.includes("下部点选");
			Ledger.open=true;await wait();
			const BuiltOnce=Ledger.querySelectorAll(".codex-ledger-material").length===160 && Ledger.textContent.includes(User.ContextLabel);
			Ledger.open=false;await wait();Ledger.open=true;await wait();
			const Kept=Ledger.querySelectorAll(".codex-ledger-material").length===160;
			Ledger.open=false;await wait();View.MessagesElement.scrollTop=0;
			const Term=A.find(E=>E.textContent==="定理 2.4");
			const S=window.getSelection();S.selectAllChildren(Term);Term.click();
			const Copyable=!Preview.Active && S.toString()==="定理 2.4";S.removeAllRanges();
			window.previewTrail=async()=>{
				Term.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter"}));await Preview.Active.ready;
				const Panel=Preview.Active.contentEl, Select=Panel.querySelector(".codex-math-trail select");
				const buttons=Panel.querySelectorAll(".codex-math-trail button");
				const Exact=Select.selectedIndex===1 && drawn[0][0]===20 && Select.options.length===3;
				const move=async i=>{buttons[i].click();for(let k=0;k<15 && Panel.querySelector("[aria-busy]");k++){await wait();}};
				await move(0);const Prior=Select.selectedIndex===0 && buttons[0].disabled && drawn.at(-1)[0]===6;
				await move(1);await move(1);
				const Focus=drawn.at(-1).join()==="74,true"&&buttons[1].disabled&&Panel.textContent.includes("提问时的局部图");
				Panel.querySelector(".codex-preview-range button").click();await wait();await wait();
				const Whole=drawn.at(-1).join()==="74,false";
				await move(0);
				window.finishTrail=async()=>{
					Panel.querySelector(".mod-cta").click();await wait();
					const Page=opened.join()===Path+"#page=20",Before=drawn.length;
					changed=true;Term.click();await Preview.Active.ready;
					const Stale=Preview.Active.contentEl.textContent.includes("版本已变化")&&drawn.length===Before;
					Preview.close();await wait();
					return {Page,StaleMath:Stale,FocusRestored:document.activeElement===Term};
				};
				return {MathOrder:Exact&&Prior,FocusCrop:Focus&&Whole,OneLoad:reads===1,TrailFit:Panel.scrollWidth<=Panel.clientWidth+1};
			};
			return {Lazy:!!Empty&&BuiltOnce&&Kept,Copyable,ChapterFit:Root.scrollWidth<=Width+1,
				NoHints:!Root.querySelector(".codex-math-anchor[title],.codex-math-anchor[aria-label]"),
				Preserved:find(".codex-assistant .codex-message-body").textContent===Answer.Text};
		},
		joint:async()=>{
			User.Sources=[...User.Sources,{...User.Sources[1],Page:21,Id:"proof"}];
			User.Reading={...User.Reading,Entries:[...User.Reading.Entries,{Kind:"pdf-image",Outcome:"returned",Page:21}]};
			Answer.Text="定理 2.4（PDF 第 20 页）把变化率化成对多项式求导。\n定理 2.4 的证明（PDF 第 21 页）说明了这一步为何成立。\n\n依据：定义 1.2（PDF 第 6 页） → 定理 2.4 及其证明（PDF 第 20、21 页） → 式 (7.1)（PDF 第 74 页）";
			View.refresh();await View.render_messages();await wait();
			const Links=Root.querySelectorAll(".codex-math-path .codex-math-anchor"),clicked=[];
			View.LinkPreview.trail=(L,I)=>clicked.push([L.map(x=>x.Ref.Page),I]);
			Links[1]?.click();
			return {JointContents:find(".codex-assistant .codex-message-body").textContent===Answer.Text,
				JointMapped:Links.length===3 && clicked.length===1 && clicked[0][1]===1 && clicked[0][0].join()==="6,20,21,74",
				JointFits:Root.scrollWidth<=Width+1};
		},
		network:async()=>window.testNetwork({Root,User,Answer,Session,View,Path,Width,wait,find}),
		audit:async()=>window.auditFixture({Root,User,Answer,Session,View,Owner,Width,wait,find}),
		closeCheck:()=>Dialog.close(),
		proof:async()=>{
			const Previous=View.Input.value,Events=sent;
			User.Text="请核验推导：\n已知：0<t<1\n目标：t²<t\nt>1\nt²<t";
			Answer.Text="第二行的方向应当反过来。\n\n> [!example]- 核验推导\n> 已知：$0<t<1$\n> 目标：$t²<t$\n> 1. $1-t>0$\n> 2. $t(1-t)>0$\n> 3. $t²<t$";
			View.refresh();await View.render_messages();await wait();
			const Buttons=Root.querySelectorAll(".codex-proof-entry button");
			const status=()=>Dialog.contentEl.querySelector(".codex-proof-summary").dataset.verdict;
			const run=()=>Dialog.contentEl.querySelector(".mod-cta").click();
			Buttons[0].click();run();const original=status()==="conflict";
			Dialog.close();Buttons[1].click();run();const corrected=status()==="verified";Dialog.close();
			find(".codex-context-questions button:nth-child(3)").click();await wait();
			const Choose=Dialog.contentEl.querySelector("select");Choose.value="0";Choose.dispatchEvent(new Event("change"));
			const Replace=Dialog.contentEl.querySelector(".codex-proof-replace button");
			if(Replace) { Replace.click(); }
			const Box=Dialog.contentEl.querySelector("textarea");
			const coverage=status()==="gap"&&Dialog.contentEl.querySelector(".codex-proof-witness").textContent.includes("x=0");
			const fits=()=>Dialog.contentEl.scrollWidth<=Dialog.contentEl.clientWidth+1;
			const Before=fits();
			window.completeProof=()=>{
				Dialog.contentEl.querySelector(".codex-proof-summary button").click();
				const focus=Box.value.slice(Box.selectionStart,Box.selectionEnd)==="情形 x>0";
				Box.value=Box.value.replace("x>0","x≥0");Box.dispatchEvent(new Event("input"));
				const reset=!status();
				Box.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,ctrlKey:true}));
				const ime=!status();run();
				Dialog.contentEl.querySelector(".codex-proof-trace details").open=true;
				return {focus,reset,ime,passed:status()==="verified",fits:fits(),offline:sent===Events,draft:Previous===View.Input.value};
			};
			return {original,corrected,coverage,Before};
		},
		check:async()=>{
			const events=sent;
			find(".codex-check[data-state=conflict] .codex-check-state button").click();await wait();
			const D=Dialog.contentEl;
			const state=()=>D.querySelector(".codex-check-output").dataset.verdict;
			const conflict=state()==="conflict";
			const Fact=D.querySelectorAll("textarea")[1];
			Fact.value="k=1/2";Fact.dispatchEvent(new Event("input"));D.querySelector(".mod-cta").click();
			const trueStep=state()==="consistent";Dialog.close();
			find(".codex-context-questions button:last-child").click();await wait();
			Dialog.contentEl.querySelector("details").open=true;
			Dialog.contentEl.querySelector("details button").click();await wait();
			const sample=Dialog.contentEl.querySelector(".codex-check-output").dataset.verdict==="conflict";
			const fits=Dialog.contentEl.scrollWidth<=Dialog.contentEl.clientWidth+1;
			window.closeAfterShot=()=>Dialog.close();
			return {conflict,trueStep,sample,fits,offline:events===sent};
		},
		projection:async()=>{
			const File="示例/三次测量.pdf";
			Session.Title="三次测量，一个系数";
			User.Text="定理里的两个引理各起什么作用？";
			User.ContextLabel="三次测量.pdf · 第 4 页 · 仅位置";
			User.Context=Sidebar.position_snapshot(File,"阅读",{Page:4});
			User.Sources=[2,3,4].map(Page=>({Kind:"pdf",Host:"desktop-read",Id:"proof-"+Page,Path:File,Version,CapturedAt:"test",
				VersionKind:"pdf-bytes",Purpose:"read",Page,ImageKind:"page",PathExact:true,Truncated:false}));
			User.Reading={schemaVersion:1,Mode:"local",PdfVersion:Version,Entries:[2,3,4].map(Page=>({Kind:"pdf-image",Page,Outcome:"returned"}))};
			Owner.Capture.Snapshot=null;Owner.Capture.reading_path=()=>File;
			View.forget_attachment();View.Input.value="";View.Input.dispatchEvent(new Event("input"));
			const math={nodes:[{id:"a",label:"引理 2.1",page:2},{id:"b",label:"引理 2.2",page:2},
				{id:"c",label:"定理 3.1",page:3,through:4,aliases:["最佳逼近系数"]},{id:"d",label:"式 (3.3)",page:4,owner:"c"}],
				edges:[{from:"a",to:"d",kind:"condition"},{from:"b",to:"d",kind:"basis"},{from:"d",to:"c",kind:"step"}]};
			Answer.Text="引理 2.1 选出让残差正交的系数。引理 2.2 再把误差平方拆成两项，得到式 (3.3)。偏离这个系数，误差平方就会严格增大。这就证明了定理 3.1 中的最优性和唯一性。\n\n~~~codex-ui\n"+
				JSON.stringify({schemaVersion:1,plots:[],symbols:[],math})+"\n~~~";
			View.refresh();await View.render_messages();await wait();
			const Network=find(".codex-answer-network");
			Network.open=true;await wait();
			const Shape=Network.querySelectorAll(".codex-basis-tree li").length===4;
			Network.querySelector(":scope > button").click();await wait();
			const route=find(".codex-object-track");
			route.open=true;await wait();
			const title=route.querySelectorAll("button")[1].textContent;
			route.open=false;
			Root.style.height="980px";
			View.MessagesElement.scrollTop=0;
			return {Shape,TwoLemmas:Network.querySelectorAll(".codex-network-side:first-child .codex-network-item").length===2,
				OwnerMatches:title.includes("定理 3.1")&&title.includes("式 3.3"),NativeDock:!!find(".codex-dock .codex-options")};
		},
		interrupt:async()=>{
			User.CompletionStatus="interrupted";Session.Messages=[User];View.refresh();await View.render_messages();await wait();
			return {KeepInterrupted:!!find(".codex-user .codex-reading-log") && !find(".codex-assistant")};
		}
	};
};
