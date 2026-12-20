import type { App } from "obsidian";
import { accessible_name, error_text } from "../ui-helpers";
import type { SidebarLinkPreview } from "../sidebar-link-preview";
import { connections, type BookEdge, type ConnectionKind, type NamedItem } from "./book-network";
import { Bookshelf } from "./bookshelf";
import type { BookStore } from "./book-store";
import { location_id, type BookSnapshot } from "./textbook";
import { find_concepts, keywords } from "./concepts";
import { pdf_stamp, type PdfReader } from "./reader";
import { open_pdf_preview } from "./page-preview";
import { comparison, path_view, trail_names } from "./path-view";
import { destination, notation_path, type Trail } from "./book-routes";

interface ShelfOptions
{
	App:App;
	Root:HTMLElement;
	Book:BookSnapshot;
	Page:number;
	Store:BookStore;
	Preview:SidebarLinkPreview;
	Reader:PdfReader;
	Check:()=>void;
	Notify:(Message:string)=>void;
	Criteria:(I:NamedItem)=>void;
}
function button(Root:HTMLElement,Label:string,Click:()=>void)
{
	const B=Root.createEl("button",{text:Label,attr:{type:"button"}});
	B.addEventListener("click",Click);return B;
}
const position=(I:NamedItem)=>I.Label+" · "+I.Page+(I.Through?"–"+I.Through:"")+" 页";
function describe(I:NamedItem)
{
	return [position(I),...keywords(I.Concept).slice(0,1)].join(" · ");
}
function notation(Root:HTMLElement,Item:NamedItem)
{
	const Symbols=Item.Notations;
	if(!Symbols?.length) { return; }
	const Menu=Root.createEl("select");
	accessible_name(Menu,Item.Volume.Path+" 的记号");
	for(const S of Symbols) { Menu.createEl("option",{value:S.symbol,text:S.symbol+"："+S.meaning+(S.from?" · "+S.from:"")}); }
	return Menu;
}

export class ShelfView
{
	private readonly Stop=new AbortController();
	private Compare?:AbortController;
	private Shelf!:Bookshelf;
	private Origin!:NamedItem;
	private Text="";
	private Limit=10;
	constructor(private Options:ShelfOptions) {}
	private stamp=(Path:string)=>{
		const F=this.Options.App.vault.getFileByPath(Path);
		return F && F.path===Path && F.extension.toLowerCase()==="pdf"?pdf_stamp(F):undefined;
	};
	private check=()=>{
		this.Options.Check();
		if(this.Stop.signal.aborted) { throw Error("已离开跨书对照"); }
	};
	close()
	{
		this.Stop.abort();
		this.Compare?.abort();
	}
	async start()
	{
		const {Root,Store,Book,Page,Notify}=this.Options;
		Root.empty();
		const Progress=Root.createDiv({cls:"codex-shelf-note",text:"正在查本机教材索引…",attr:{role:"status"}});
		try
		{
			const Shelf=new Bookshelf(Store,this.stamp);
			await Shelf.load(Book,this.check,(I,N)=>Progress.setText("正在查本机教材索引 · "+I+" / "+N));
			this.check();
			this.Shelf=Shelf;
			const First=Shelf.center(Book.Path,Page);
			if(!First) { Progress.setText("本书还没有条目。请先读取目录、补录会话或在「页码」标记一项。");return; }
			this.choose(First);
		}
		catch(E) { if(!this.Stop.signal.aborted) { Progress.setText("无法载入跨书索引");Notify(error_text(E)); } }
	}
	private choose(Item:NamedItem)
	{
		this.Origin=Item;this.Text="";this.Limit=10;this.browse();
	}
	private browse()
	{
		this.Compare?.abort();
		const {Root,Book,Page,Reader,Store,Notify}=this.Options,S=this.Shelf,I=this.Origin;
		Root.empty();
		const Top=Root.createDiv({cls:"codex-shelf-tools"});
		Top.createSpan({text:S.total+" 本 · "+S.count+" 项 · 仅本机"});
		if(I.Volume.Path!==Book.Path) { button(Top,"回本书",()=>this.choose(S.center(Book.Path,Page)!)); }
		button(Top,"刷新",()=>void this.start());
		Root.createDiv({cls:"codex-shelf-path",text:I.Volume.Path});
		const Local=S.items(I.Volume.Path);
		const Row=Root.createDiv({cls:"codex-shelf-tools"});
		const Picker=Row.createEl("select");
		accessible_name(Picker,"从这个条目出发");
		const SetItems=(Items:NamedItem[])=>{
			Picker.empty();
			for(const L of Items.slice(0,80))
			{ Picker.createEl("option",{text:position(L),value:location_id(L)}); }
			if(!Items.slice(0,80).includes(I)) { Picker.createEl("option",{text:position(I),value:location_id(I)}); }
			Picker.value=location_id(I);
		};
		SetItems(Local);
		if(Local.length>80)
		{
			const Filter=Root.createEl("input",{type:"search",attr:{placeholder:"筛选出发条目（显示前 80 项）"}});
			Row.before(Filter);accessible_name(Filter,"筛选出发条目");
			Filter.addEventListener("input",E=>{
				if(!(E as InputEvent).isComposing) { SetItems(Filter.value.trim()?find_concepts(Local,Filter.value,true).map(H=>H.Item as NamedItem):Local); }
			});
		}
		Picker.addEventListener("change",()=>this.choose(S.center(I.Volume.Path,I.Page,Picker.value)!));
		const Open=button(Row,"看原页",()=>this.preview(I,Open));
		if(I.Volume.Path===Book.Path)
		{
			button(Row,I.Criteria?"已录条件 · "+I.Criteria.Requires.length:"核对条件",()=>this.Options.Criteria(I));
		}
		const Topics=keywords(I.Concept).slice(0,5);
		if(Topics.length) { Root.createDiv({text:Topics.join(" · "),cls:"codex-shelf-note"}); }
		const Peers=S.peers(I);
		if(Peers.length)
		{
			Root.createEl("strong",{text:"已关联"});
			for(const {Edge,Item,Forward} of Peers)
			{
				const Kind=Edge.Kind==="basis"?(Forward?"用在":"依据"):connections[Edge.Kind];
				const Symbols=Edge.Kind==="notation"?" · "+(Forward?Edge.Left.Symbol:Edge.Right.Symbol)+" ↔ "+(Forward?Edge.Right.Symbol:Edge.Left.Symbol):"";
				const Card=Root.createDiv({cls:"codex-shelf-row is-linked"});
				const View=button(Card,Item.Volume.Path,()=>void this.compare(Item,Edge));
				View.createSpan({text:Kind+Symbols+" · "+position(Item)});
				button(Card,"以此为中心",()=>this.choose(Item));
			}
		}
		const {Results,Cut}=S.routes(I);
		if(Results.length)
		{
			const Paths=Root.createEl("details",{cls:"codex-shelf-routes"});
			Paths.createEl("summary",{text:"跨书路径 · "+Results.length+(Cut?"+":"")});
			for(const T of Results)
			{
				const Target=destination(T),Card=Paths.createDiv({cls:"codex-shelf-row"});
				const Pick=button(Card,Target.Volume.Path,()=>void this.route(T));
				const Mapping=notation_path(T).join(" ↔ ");
				Pick.createSpan({text:[trail_names[T.Kind],T.Steps.length+" 步",Mapping||Target.Label].join(" · ")});
			}
			if(Cut) { Paths.createDiv({cls:"codex-shelf-note",text:"仅列出部分短路径，可选择中间条目继续查找。"}); }
		}
		const Input=Root.createEl("input",{type:"search",attr:{placeholder:"跨书搜概念、符号或编号"}});
		accessible_name(Input,"跨书查找");Input.value=this.Text;
		const List=Root.createDiv({cls:"codex-shelf-results"});
		let Ticket=0;
		const Draw=(Hits:ReturnType<Bookshelf["search"]>)=>{
			List.empty();
			if(!Hits.length) { List.createDiv({cls:"codex-shelf-note",text:S.total<2?
				"打开另一本教材并建立索引后，就能在这里对照。":this.Text?"未找到其他匹配条目":"没有更多建议。也可直接搜索另一种说法。"});return; }
			List.createDiv({cls:"codex-shelf-note",text:this.Text?"匹配条目 · "+Hits.length:"建议对照 · "+Hits.length});
			for(const H of Hits.slice(0,this.Limit))
			{
				const L=H.Item;
				const Card=List.createDiv({cls:"codex-shelf-row"});
				const Select=button(Card,L.Volume.Path,()=>void this.compare(L));
				Select.createSpan({text:position(L)});
				Select.createSpan({text:(this.Text?"匹配：":"相关：")+(H.Related??H.Match)});
				button(Card,"对照",()=>void this.compare(L));
			}
			if(Hits.length>this.Limit) { button(List,"查看更多",()=>{this.Limit+=10;Draw(Hits);}); }
		};
		const Refresh=()=>{
			const Id=++Ticket;
			if(S.count<768 || !this.Text.trim()) { Draw(S.search(I,this.Text));return; }
			const Current=()=>!this.Stop.signal.aborted && Id===Ticket && Root.contains(List);
			List.empty();
			List.createDiv({cls:"codex-shelf-note",attr:{role:"status"},text:"正在查找…"});
			void S.search_reader(I,this.Text,Current).then(Hits=>{
				if(Current() && Hits) { Draw(Hits); }
			}).catch(E=>{ if(Current()) { List.empty();Notify(error_text(E)); } });
		};
		const Search=()=>{
			if(this.Text===Input.value) { return; }
			this.Text=Input.value;this.Limit=10;Refresh();
		};
		Input.addEventListener("input",E=>{ if(!(E as InputEvent).isComposing) { Search(); } });
		Input.addEventListener("compositionend",Search);Refresh();
		if(S.Unchecked.length)
		{
			const Group=Root.createEl("details");
			Group.createEl("summary",{text:"待核对版本 · "+S.Unchecked.length});
			const Choice=Group.createEl("select");
			accessible_name(Choice,"核对旧版索引");
			for(const P of S.Unchecked) { Choice.createEl("option",{value:P,text:P}); }
			const Verify=button(Group,"核对所选 PDF",async()=>{
				if(Verify.disabled) { return; }
				Verify.disabled=true;
				try
				{
					this.check();
					const Path=Choice.value;
					const Doc=await Reader.open_lookup(Path,this.Stop.signal);
					this.check();Doc.check();
					const B=await Store.visit({Scope:Book.Scope,Path,Stamp:Doc.Stamp,Version:Doc.Version,Pages:Doc.Pages});
					this.check();Doc.check();
					if(!B.Data.Locations.length || B.Paused) { throw Error("当前版本没有可用条目，请先打开该书建立索引"); }
					await this.start();
				}
				catch(E) { if(!this.Stop.signal.aborted) { Notify(error_text(E)); } }
				finally { Verify.disabled=false; }
			});
		}
	}
	private async route(T:Trail)
	{
		this.Compare?.abort();
		const Stop=this.Compare=new AbortController();
		const {Root,Notify}=this.Options;
		Root.empty();Notify("");
		const Bar=Root.createDiv({cls:"codex-shelf-tools"});
		const Back=button(Bar,"返回列表",()=>this.browse());
		const Status=Bar.createSpan({attr:{role:"status"},text:"核对路径…"});
		try
		{
			await this.Shelf.inspect(T,()=>{
				this.check();if(Stop.signal.aborted) { throw Error("已退出路径"); }
			});
			if(Stop.signal.aborted) { return; }
			Status.remove();
			path_view(Root,T,(I,B)=>this.preview(I,B),I=>this.choose(I));
			Back.focus({preventScroll:true});
		}
		catch(E) { if(!Stop.signal.aborted) { Status.setText(error_text(E)); } }
	}
	private preview(I:NamedItem,Trigger:HTMLElement)
	{
		try {
			this.check();
			if(!this.Shelf.current(I.Volume)) { throw Error("教材已变化，请刷新后核对"); }
			this.Options.Preview.textbook(I.Volume.Path,I.Volume.Version,I.Page,Trigger,I.Through);
		}
		catch(E) { this.Options.Notify(error_text(E)); }
	}
	private async compare(Other:NamedItem,Edge?:BookEdge)
	{
		this.Compare?.abort();
		const Compare=this.Compare=new AbortController();
		const {Root,Notify,Store,App}=this.Options,I=this.Origin;
		const Check=()=>{
			this.check();
			if(Compare.signal.aborted || !this.Shelf.current(I.Volume) || !this.Shelf.current(Other.Volume))
			{ throw Error("对照材料已变化，请刷新后核对"); }
		};
		Root.empty();Notify("");
		const Top=Root.createDiv({cls:"codex-shelf-tools"});
		const Back=button(Top,"返回列表",()=>this.browse());
		const Status=Top.createSpan({text:"核对原页…",attr:{role:"status"}});
		const Pair=Root.createDiv({cls:"codex-shelf-pair"});
		const Controls=Root.createDiv({cls:"codex-shelf-tools"});
		const Select=Controls.createEl("select");
		accessible_name(Select,"两者的关系");
		if(!Edge) { Select.createEl("option",{value:"",text:"选择关系…"}); }
		const CanMap=!!I.Notations?.length && !!Other.Notations?.length;
		const [Left,Right]=Edge && Edge.Left.Path!==I.Volume.Path?[Other,I]:[I,Other];
		for(const [K,V] of Object.entries(connections))
		{
			if(K!=="notation" || CanMap || Edge?.Kind===K) { Select.createEl("option",{text:V,value:K}); }
		}
		if(Edge) { Select.value=Edge.Kind;Select.disabled=true; }
		const Menus=[Left,Right].map((Item,Side)=>{
			const Col=Pair.createDiv({cls:"codex-shelf-side"});
			Col.createEl("strong",{text:Item.Volume.Path});
			Col.createDiv({text:describe(Item)});
			const Open=button(Col,"",()=>this.preview(Item,Open));
			accessible_name(Open,"放大 "+Item.Volume.Path+" 第 "+Item.Page+" 页");
			const Canvas=Open.createEl("canvas");
			const Symbol=notation(Col,Item);
			if(Symbol && Edge) { Symbol.value=(Side?Edge.Right.Symbol:Edge.Left.Symbol)??"";Symbol.disabled=true; }
			return {Canvas,Symbol,Item};
		});
		const Difference=Root.createDiv();
		const Symbols=()=>{
			const Mapping=Select.value==="notation";
			for(const M of Menus) { if(M.Symbol) { M.Symbol.hidden=!Mapping; } }
			Difference.empty();
			const A=Menus[0].Symbol?.value,B=Menus[1].Symbol?.value;
			comparison(Difference,Left,Right,Mapping && A && B?{Left:A,Right:B}:undefined);
			Difference.hidden=!Difference.childElementCount;
		};
		for(const M of Menus) { M.Symbol?.addEventListener("change",Symbols); }
		Symbols();
		// Limit peak memory on a tablet: never have both PDF.js previews open.
		const Save=button(Controls,Edge?"撤销关联":"确认关联",async()=>{
			if(Save.disabled) { return; }
			Save.disabled=true;Back.disabled=true;
			try
			{
				Check();
				const Mapping=Select.value==="notation";
				const Choice=Edge?{Remove:Edge}:{Kind:Select.value as ConnectionKind,
					LeftSymbol:Mapping?Menus[0].Symbol?.value:undefined,RightSymbol:Mapping?Menus[1].Symbol?.value:undefined};
				this.Shelf.Edges=await Store.relate(Left,Right,Choice,Check);
				Check();
				this.browse();Notify(Edge?"已撤销两书间的关联":"已在本机关联两个条目");
			}
			catch(E) { if(!Compare.signal.aborted) { Notify(error_text(E));Back.disabled=false; } }
		});
		if(!Edge) { Save.addClass("mod-cta"); }
		Save.disabled=true;
		let Ready=false;
		Select.addEventListener("change",()=>{Symbols();Save.disabled=!Ready || !Select.value;});
		try
		{
			for(const {Canvas,Item} of Menus)
			{
				Check();
				const F=App.vault.getFileByPath(Item.Volume.Path);
				if(!F) { throw Error("教材已移走，未建立关联"); }
				const PDF=await open_pdf_preview(App,F,Compare.signal,Item.Volume.Version);
				try { Check();await PDF.draw(Item.Page,Canvas); }
				finally { await PDF.close(); }
			}
			Check();Status.setText("轻点原页放大");Ready=true;Save.disabled=!Select.value;
		}
		catch(E)
		{
			if(!Compare.signal.aborted) { Status.setText("无法核对");Notify(error_text(E)); }
		}
	}
}
