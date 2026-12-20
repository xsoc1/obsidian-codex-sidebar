import { Modal, type App } from "obsidian";
import type { ChatMessage } from "../history";
import { SidebarLinkPreview } from "../sidebar-link-preview";
import { render_network } from "../interactive/network-view";
import { accessible_name, error_text } from "../ui-helpers";
import { heading_label, math_label, math_tokens, printed_heading, section_first } from "../interactive/math-labels";
import type { PdfReadDocument } from "./lookup";
import type { BookStore } from "./book-store";
import type { PdfReader } from "./reader";
import { calibrate, from_outline, location_id, merge_book, printed_locations, type BookSnapshot, type Location } from "./textbook";
import { chapter_hint, find_concepts, keywords } from "./concepts";
import { term } from "../interactive/math-protocol";
import { message_index, suggested_conditions } from "./book-turn";
import { criteria } from "../math/comparison";
import { phrase_key, reader_phrases } from "./recall";
import { ShelfView } from "./shelf-view";

interface BookOptions
{
	Path:string;
	Page:number;
	Scope:string;
	Reader:PdfReader;
	Store:BookStore;
	Messages:readonly ChatMessage[];
	Current:()=>boolean;
}

function button(Root:HTMLElement,Title:string,Run:()=>void)
{
	const B=Root.createEl("button",{text:Title,attr:{type:"button"}});
	B.addEventListener("click",Run);
	return B;
}

export class TextbookDialog extends Modal
{
	private Controller=new AbortController();
	private Preview=new SidebarLinkPreview(this.app);
	private Book!:BookSnapshot;
	private Doc!:PdfReadDocument;
	private Body!:HTMLElement;
	private Status!:HTMLElement;
	private Filter="";
	private Pane="条目";
	private Limit=32;
	private Selected?:string;
	private Next=0;
	private Busy=false;
	private Shelf?:ShelfView;
	constructor(AppValue:App, private Options:BookOptions, private Closed:()=>void) { super(AppValue); }
	private check()
	{
		if(!this.Options.Current() || this.Controller.signal.aborted) { throw Error("连接或会话已切换，请重新打开索引"); }
		this.Doc?.check();
	}
	async onOpen()
	{
		this.setTitle("教材索引");
		this.modalEl.addClass("codex-textbook");
		const {Path,Reader,Store,Scope}=this.Options;
		this.contentEl.createDiv({text:Path,cls:"codex-book-path"});
		this.Body=this.contentEl.createDiv();
		this.Status=this.contentEl.createDiv({cls:"codex-book-status",attr:{role:"status"}});
		this.Status.setText("正在核对 PDF 版本…");
		try
		{
			this.Doc=await Reader.open_lookup(Path,this.Controller.signal);
			this.check();
			this.Book=await Store.visit({Scope,Path,Version:this.Doc.Version,Pages:this.Doc.Pages,Stamp:this.Doc.Stamp});
			this.check();
			this.Status.setText("");
			this.render();
		}
		catch(E) { this.Status.setText(error_text(E)); }
	}
	private async run(Action:()=>Promise<BookSnapshot>,Message:string)
	{
		if(this.Busy) { return; }
		this.Busy=true;
		this.Body.setAttribute("aria-busy","true");
		try
		{
			this.check();
			const Next=await Action();
			this.check();
			this.Book=Next;this.render();
			this.Status.setText(Message);
		}
		catch(E) { this.Status.setText(error_text(E)); }
		finally { this.Busy=false;this.Body.removeAttribute("aria-busy"); }
	}
	private openPage(Page:number,Trigger:HTMLElement,Through?:number)
	{
		try
		{
			this.check();
			this.Preview.textbook(this.Options.Path,this.Book.Version,Page,Trigger,Through);
		}
		catch(E) { this.Status.setText(error_text(E)); }
	}
	private async directory()
	{
		const Doc=this.Doc;
		const Pages=await Doc.labels?.();
		this.check();
		const Rows=[];
		let Cursor=this.Next;
		if(Doc.outline)
		{
			do
			{
				const Result=await Doc.outline("",Cursor,()=>this.check());
				this.check(); Rows.push(...Result.outline);
				Cursor=Result.next_offset??0;
			} while(Cursor && Rows.length<240);
		}
		if(!Rows.length && !Pages?.length) { throw Error("这份 PDF 没有可读取的书签或页标签，可手动校准页码"); }
		const Value=await this.Options.Store.merge(this.Book,{...from_outline(Rows),PageLabels:Pages});
		this.Next=Cursor;
		return Value;
	}
	private async collect()
	{
		const {Messages,Store}=this.Options;
		const Users=new Map(Messages.filter(M=>M.Role==="user" && M.Reading?.PdfVersion===this.Book.Version && M.TurnId).map(M=>[M.TurnId,M]));
		const Delta={Locations:[] as BookSnapshot["Data"]["Locations"],Links:[] as BookSnapshot["Data"]["Links"]};
		for(const M of Messages)
		{
			const U=M.Role==="assistant" && Users.get(M.TurnId);
			if(!U) { continue; }
			const Index=message_index(U,M,this.Book);
			Delta.Locations.push(...Index.Locations??[]);Delta.Links.push(...Index.Links??[]);
		}
		if(!Delta.Locations.length) { throw Error("当前会话没有可核对的同版条目"); }
		return Store.merge(this.Book,Delta);
	}
	private render()
	{
		const {Page,Store}=this.Options,Book=this.Book,Data=Book.Data;
		this.Shelf?.close();this.Shelf=undefined;
		this.Body.empty();
		const Summary=this.Body.createDiv({cls:"codex-book-toolbar"});
		const Current=button(Summary,"第 "+Page+" 页",()=>this.openPage(Page,Current));
		Summary.createSpan({text:Data.Locations.length+" 条目 · "+Data.Chapters.length+" 书签"+(Book.Paused?" · 已暂停":"")});
		const Edges=Data.Links.filter(E=>E.Confirmed!==false);
		if((this.Pane==="页码" || this.Pane==="跨书") && Book.Paused) { this.Pane="条目"; }
		this.modalEl.classList.toggle("is-cross-book",this.Pane==="跨书");
		const Tabs=this.Body.createDiv({cls:"codex-book-tabs"});
		for(const Name of ["条目","依赖","跨书","页码"])
		{
			const B=button(Tabs,Name,()=>{
				this.Pane=Name;this.Status.setText("");this.render();
				this.Body.querySelector<HTMLElement>(".codex-book-tabs [aria-pressed=true]")?.focus({preventScroll:true});
			});
			B.setAttribute("aria-pressed",String(this.Pane===Name));
			B.disabled=(Name==="页码" || Name==="跨书") && Book.Paused;
		}
		if(this.Pane==="跨书")
		{
			this.Shelf=new ShelfView({App:this.app,Book,Root:this.Body.createDiv({cls:"codex-shelf"}),Store,Page,
				Preview:this.Preview,Reader:this.Options.Reader,Check:()=>this.check(),Notify:M=>this.Status.setText(M),
				Criteria:I=>this.criteria(I)});
			void this.Shelf.start();
			return;
		}
		if(this.Pane==="依赖")
		{
			const Graph=this.Body.createDiv({cls:"codex-book-network"});
			Graph.createDiv({cls:"codex-reading-hint",text:Edges.length ? Edges.length+" 条关系 · 已核对 "+Edges.filter(E=>E.Confirmed).length+" 条" : "暂时没有明确的依赖。可在条目中补录当前会话。"});
			const Places=new Map(Data.Locations.map(L=>[location_id(L),L]));
			const Entries=Data.Locations.map(L=>({Id:location_id(L),Label:L.Label,Place:"第 "+L.Page+(L.Through?"–"+L.Through:"")+" 页",
				Hint:[L.Owner && Places.get(L.Owner)?.Label,L.Concept?.aliases?.[0]??L.Concept?.terms?.[0]].filter(Boolean).join(" · ")}));
			render_network(Graph,Entries,Edges,{
				Open:(Id,B)=>{ const L=Places.get(Id)!;this.openPage(L.Page,B,L.Through); },
				Review:(Root,E)=>{
					if(Book.Paused) { return; }
					const Edge=Edges.find(Link=>Link.From===E.From && Link.To===E.To)!;
					const Change=(Confirmed:boolean|undefined)=>{
						this.Selected=E.To;
						void this.run(()=>Store.update(Book,Current=>{
							const L=Current.Links.find(X=>X.From===E.From && X.To===E.To);
							if(!L) { throw Error("关系有变化，请重新打开索引"); }
							if(Confirmed===undefined) { delete L.Confirmed; } else { L.Confirmed=Confirmed; }
						}),Confirmed===true?"已核对这条关系":Confirmed===false?"已忽略这条关系":"已撤销核对");
					};
					const Bar=Root.createDiv({cls:"codex-book-review"});
					button(Bar,Edge.Confirmed?"撤销核对":"确认",()=>Change(Edge.Confirmed?undefined:true));
					if(!Edge.Confirmed) { button(Bar,"忽略",()=>Change(false)); }
				}
			},this.Selected);
			if(!Book.Paused && Edges.length!==Data.Links.length)
			{
				button(Graph,"恢复已忽略的关系",()=>void this.run(()=>Store.update(Book,D=>{
					for(const E of D.Links) { if(E.Confirmed===false) { delete E.Confirmed; } }
				}),"已恢复为待核对"));
			}
		}
		if(this.Pane==="条目") { this.list(); }
		if(this.Pane==="页码") { this.calibration(); }
		this.management();
	}
	private list()
	{
		const {Store}=this.Options,Book=this.Book,Data=Book.Data;
		const Table=this.Body.createDiv({cls:"codex-book-list"});
		const Input=Table.createEl("input",{type:"search",attr:{placeholder:"概念、符号、式号或页码"}});
		accessible_name(Input,"查教材条目");
		Input.value=this.Filter;
		const Rows=Table.createDiv();
		const ById=new Map(Data.Locations.map(L=>[location_id(L),L]));
		const Captions=new Map(Data.Chapters.map(C=>[(heading_label(C.Title)??C.Title)+"@"+C.Page,C.Title]));
		const Terms=Data.Locations.map(L=>({Title:Captions.get(location_id(L))??L.Label,Page:L.Page,Item:L}));
		const Names=new Set(Terms.map(L=>L.Title+"@"+L.Page));
		const All=[...Terms,...Data.Chapters.filter(C=>!Names.has(C.Title+"@"+C.Page)).map(C=>({Title:C.Title,Page:C.Page,Item:undefined}))];
		const Draw=()=>{
			Rows.empty();
			const Origin={answer:"曾引用",text:"文字层",bookmark:"书签",user:"已核对"};
			const Needle=this.Filter.toLowerCase().replace(/\s+/g,"");
			const Numbered=printed_heading(section_first(this.Filter.trim())) || !!math_tokens(this.Filter).next().value;
			const Hits=new Map(find_concepts(Data.Locations,this.Filter,true).map(H=>[H.Item,H]));
			const Score=(L?:Location)=>L?Hits.get(L)?.Score??0:0;
			const Entries=All.filter(R=>Score(R.Item) || !Numbered && R.Title.toLowerCase().replace(/\s+/g,"").includes(Needle) ||
				String(R.Page)===Needle || R.Item?.Through && Number(Needle)>R.Page && Number(Needle)<=R.Item.Through)
				.sort((A,B)=>Score(B.Item)-Score(A.Item) || A.Page-B.Page);
			if(!Entries.length) { Rows.createDiv({cls:"codex-book-empty",text:this.Filter?"没有匹配条目":"阅读后会积累同版位置。也可以先读取目录。"}); }
			for(const E of Entries.slice(0,this.Limit))
			{
				const Row=Rows.createDiv({cls:"codex-book-row"});
				const Item=E.Item;
				const Match=Item && Hits.get(Item)?.Match;
				const Topic=Item && (Match && Match!==Item.Label?Match:keywords(Item.Concept)[0]);
				const Parent=Item?.Owner && ById.get(Item.Owner);
				const Tag=Item?(Item.Checked?"已核对":Origin[Item.Via]):"目录";
				const Open=button(Row,E.Title,()=>this.openPage(E.Page,Open,Item?.Through));
				const Place="第 "+E.Page+(Item?.Through?"–"+Item.Through:"")+" 页";
				const OriginLine=Open.createSpan({text:Place});
				OriginLine.createSpan({cls:"codex-book-origin",text:" · "+Tag});
				const Hint=[Parent && Parent.Label,Topic && !E.Title.includes(Topic) && Topic].filter(Boolean).join(" · ");
				if(Hint) { Open.createSpan({text:Hint}); }
				const Related=Item && Hits.get(Item)?.Related;
				if(Related) { Open.createSpan({text:"相关："+Related,cls:"codex-concept-match"}); }
				const Chapter=Item && Hits.size>1 && chapter_hint(Data.Chapters,E.Page);
				if(Chapter) { Open.createSpan({text:Chapter}); }
				if(Item && !Book.Paused) { this.conceptEditor(Row,Item); }
				if(!Book.Paused && Item && Item.Via!=="user")
				{
					button(Row,Item.Checked?"撤销核对":"核对无误",()=>void this.run(()=>Store.update(Book,D=>{
						const L=D.Locations.find(V=>location_id(V)===location_id(Item));
						if(!L) { throw Error("条目已经变化，请重新打开"); }
						if(Item.Checked) { delete L.Checked; } else { L.Checked=true; }
					}),Item.Checked?"已撤销核对":"已记录核对过的位置"));
				}
				else if(!Book.Paused && Item)
				{
					const Undo=button(Row,"撤销标记",()=>{
						Undo.hidden=true;
						const Cancel=button(Row,"取消",()=>{Undo.hidden=false;Cancel.remove();Confirm.remove();});
						const Confirm=button(Row,"移除条目和连线",()=>void this.run(()=>Store.update(Book,D=>{
							const Id=location_id(Item);
							D.Locations=D.Locations.filter(L=>location_id(L)!==Id);
							for(const L of D.Locations) { if(L.Owner===Id) { delete L.Owner; } }
							D.Links=D.Links.filter(L=>L.From!==Id && L.To!==Id);
						}),"已移除本机标记和相关连线"));
					});
				}
			}
			if(Entries.length>this.Limit) { button(Rows,"查看更多",()=>{ this.Limit+=32;Draw(); }); }
		};
		const Search=()=>{ this.Filter=Input.value;this.Limit=32;Draw();Rows.scrollTop=0; };
		Input.addEventListener("input",E=>{ if(!(E as InputEvent).isComposing) { Search(); } });
		Input.addEventListener("compositionend",Search);Draw();
		if(!Book.Paused)
		{
			const Actions=this.Body.createDiv({cls:"codex-book-tools"});
			button(Actions,this.Next?"继续读目录":"读取目录",()=>void this.run(()=>this.directory(),"已从本机 PDF 读取书签与页标签"));
			button(Actions,"补录当前会话",()=>void this.run(()=>this.collect(),"已整理当前会话中已加载的同版引用"));
		}
	}
	private conceptEditor(Row:HTMLElement,Item:Location)
	{
		const Open=button(Row,"检索词",()=>{
			if(Panel) { Panel.remove();Panel=undefined;Open.setAttribute("aria-expanded","false");Open.setText("检索词");return; }
			const Form=Panel=Row.createDiv({cls:"codex-concept-edit"});
			Open.setAttribute("aria-expanded","true");
			Open.setText("取消");
			const Field=(Title:string,Value:string,Example:string)=>{
				const F=Form.createEl("label",{text:Title}).createEl("input",{type:"text",attr:{placeholder:Example}});
				F.value=Value;
				return F;
			};
			const Aliases=Field("别名",Item.Concept?.aliases?.join("；")??"","正交投影；最佳逼近");
			const Terms=Field("关键词",Item.Concept?.terms?.join("；")??"","误差最小；正交性");
			const Symbols=Field("符号：含义",Item.Concept?.symbols?.map(S=>S.symbol+"："+S.meaning).join("；")??"","P：投影算子；M：子空间");
			const Previous=[Aliases.value,Terms.value,Symbols.value];
			const Personal=Form.createEl("label",{text:"我的问法 · 仅本机查找"}).createEl("textarea",{
				attr:{rows:2,placeholder:"每行一个问法，例如：为什么只有这个斜率合适？"}
			});
			Personal.value=Item.Phrases?.join("\n")??"";
			const Query=this.Filter.trim();
			if(phrase_key(Query).length>=2 && Query.length<=160 && !printed_heading(section_first(Query)) && !math_tokens(Query).next().value &&
				!Item.Phrases?.some(P=>phrase_key(P)===phrase_key(Query)))
			{
				const Remember=button(Form,"填入当前问法",()=>{
					Personal.value=[Personal.value.trim(),Query].filter(Boolean).join("\n");
					Remember.remove();Personal.focus();
				});
			}
			const Split=(V:string)=>{
				const Parts=V.split(/[;；]/).map(X=>X.trim()).filter(Boolean);
				if(Parts.length>6) { throw Error("每栏最多 6 项，请用分号分隔"); }
				return Parts;
			};
			const Book=this.Book;
			button(Form,"保存检索词",()=>void this.run(()=>this.Options.Store.update(Book,D=>{
				const L=D.Locations.find(X=>location_id(X)===location_id(Item));
				if(!L || L.Curated!==Item.Curated || JSON.stringify(L.Concept)!==JSON.stringify(Item.Concept) ||
					JSON.stringify(L.Phrases)!==JSON.stringify(Item.Phrases))
				{ throw Error("检索词有变化，请重新打开核对"); }
				const Phrases=reader_phrases(Personal.value);
				if(Phrases.some(P=>printed_heading(section_first(P))||math_tokens(P).next().value))
				{ throw Error("编号会直接查找原条目，请改用不含编号的问法。"); }
				if(Phrases.length) { L.Phrases=Phrases; } else { delete L.Phrases; }
				if([Aliases,Terms,Symbols].every((F,I)=>F.value===Previous[I])) { return; }
				L.Concept={aliases:Split(Aliases.value).map(S=>term(S)),terms:Split(Terms.value).map(S=>term(S)),
					symbols:Split(Symbols.value).map(S=>{
						const I=S.search(/[:：]/);
						if(I<=0) { throw Error("请按「符号：含义」填写"); }
						return {symbol:term(S.slice(0,I),24),meaning:term(S.slice(I+1),48)};
					})};
				L.Curated=true;
			}),"已保存到本机教材索引"));
			button(Form,"核对条件与结论",()=>this.criteria(Item));
			Row.parentElement!.scrollTop=0;
			Aliases.focus();
		});
		let Panel:HTMLElement|undefined;
		Open.setAttribute("aria-expanded","false");
	}
	private criteria(Item:Location)
	{
		const Book=this.Book,Id=location_id(Item);
		this.Shelf?.close();this.Shelf=undefined;
		this.Body.empty();this.Status.empty();
		const Header=this.Body.createDiv({cls:"codex-shelf-tools"});
		button(Header,"‹ 返回",()=>this.render());
		const Source=button(Header,Item.Label+" · 第 "+Item.Page+" 页",()=>this.openPage(Item.Page,Source,Item.Through));
		const Form=this.Body.createDiv({cls:"codex-criteria-form"});
		const Need=Form.createEl("label",{text:"原文条件（每行一项）"}).createEl("textarea",{attr:{rows:4,placeholder:"空间完备\n0 ≤ k < 1"}});
		Need.value=Item.Criteria?.Requires.join("\n")??"";
		const Claim=Form.createEl("label",{text:"结论（选填）"}).createEl("input",{type:"text",attr:{placeholder:"例如：迭代收敛到唯一不动点"}});
		Claim.value=Item.Criteria?.Conclusion??"";
		Form.createDiv({text:"仅保存在本机，用于跨书对照。两栏留空可清除此记录。",cls:"codex-shelf-note"});
		const Bar=Form.createDiv({cls:"codex-shelf-tools"});
		const Import=button(Bar,"从本次会话带入",()=>{
			try
			{
				this.check();
				const Values=suggested_conditions(this.Options.Messages,Book,Item);
				if(!Values) { this.Status.setText("没有找到标注本页、同版且来源可核对的条件。");return; }
				Need.value=Values.join("\n");Import.disabled=true;
				this.Status.setText("来自已有回答，尚未保存。请对照原页确认条件。");
			}
			catch(E) { this.Status.setText(error_text(E)); }
		});
		Import.disabled=!!Need.value;
		Need.addEventListener("input",()=>{Import.disabled=!!Need.value;});
		const Save=button(Bar,"确认保存",()=>void this.run(()=>this.Options.Store.update(Book,D=>{
			const L=D.Locations.find(X=>location_id(X)===Id);
			if(!L || L.Through!==Item.Through || JSON.stringify(Item.Criteria)!==JSON.stringify(L.Criteria))
			{ throw Error("原条目有变化，请重新核对"); }
			const Value=criteria(Need.value,Claim.value);
			if(Value) { L.Criteria=Value; } else { delete L.Criteria; }
		}),Need.value.trim()?"已保存本机对照条件":"已清除本条条件"));
		Save.addClass("mod-cta");Need.focus();
	}
	private calibration()
	{
		const {Page,Store}=this.Options,Book=this.Book,Data=Book.Data;
		const Entry=this.Body.createDiv({cls:"codex-book-edit"});
		const actual=Entry.createEl("label",{text:"PDF 实际页"}).createEl("input",{type:"number",value:String(Page)});
		const name=Entry.createEl("label",{text:"条目"}).createEl("input",{type:"text",attr:{placeholder:"如 定理 3.4"}});
		const printed=Entry.createEl("label",{text:"书内页码"}).createEl("input",{type:"number",attr:{placeholder:"如 43"}});
		const Hint=Entry.createDiv({cls:"codex-reading-hint"});
		const Refresh=()=>{
			const N=Number(actual.value),Manual=Data.Calibrations.find(P=>P.Actual===N),Embedded=Data.PageLabels.find(P=>P.Actual===N);
			Hint.setText(Manual?"已核对书内第 "+Manual.Number+" 页":Embedded?"PDF 页标签："+Embedded.Number:"未校准的页码只按偏移估算。");
		};
		Refresh();actual.addEventListener("input",Refresh);
		button(Entry,"保存标记",()=>void this.run(async()=>{
			const N=Number(actual.value),Label=math_label(name.value);
			if(!Number.isInteger(N) || N<1 || N>Book.Pages || name.value.trim() && !Label || !Label && !printed.value)
			{ throw Error("请核对 PDF 实际页并填写有效的条目名称或书内页码"); }
			return Store.update(Book,D=>{
				if(Label) { merge_book(D,{Locations:[{Label,Page:N,Via:"user"}]}); }
				if(printed.value) { calibrate(D,N,Number(printed.value)); }
			});
		},"已保存本机标记"));
		button(Entry,"撤销此页校准",()=>void this.run(()=>Store.update(Book,D=>calibrate(D,Number(actual.value),null)),"已撤销手动校准"));
		button(Entry,"查书内页",()=>{
			const Found=printed_locations(Data,Number(printed.value));
			Hint.empty();
			if(!Found.length || !(Number(printed.value)>0)) { Hint.setText("没有对应页码，请先核对一页");return; }
			for(const R of Found.slice(0,12))
			{
				const Open=button(Hint,"第 "+R.page+" 页 · "+R.via,()=>this.openPage(R.page,Open));
			}
		});
	}
	private management()
	{
		const {Store}=this.Options,Book=this.Book;
		const Group=this.Body.createEl("details",{cls:"codex-book-management"});
		Group.createEl("summary",{text:"本机管理"});
		const Tools=Group.createDiv({cls:"codex-book-tools"});
		button(Tools,Book.Paused?"启用本书索引":"暂停本书索引",()=>void this.run(()=>Store.control(Book,Book.Paused?"enable":"pause"),Book.Paused?"已启用":"已暂停积累及向模型提供本书索引"));
		const Clear=button(Tools,"清除本书索引",()=>{
			Clear.hidden=true;
			const Prompt=Tools.createDiv({text:"清除此书各版本的索引、校准和跨书关联？保留原文、会话和其他书的条目。"});
			button(Prompt,"取消",()=>{Prompt.remove();Clear.hidden=false;});
			button(Prompt,"确认清除",()=>void this.run(()=>Store.control(Book,"clear"),"本书索引已清除"));
		});
	}
	onClose()
	{
		this.Shelf?.close();
		this.Controller.abort();
		this.Preview.close();
		this.contentEl.empty();
		this.Closed();
	}
}
