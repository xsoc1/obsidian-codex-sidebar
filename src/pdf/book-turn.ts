import type { ChatMessage } from "../history";
import { math_navigation } from "../interactive/math-navigation";
import { heading_label, math_tokens } from "../interactive/math-labels";
import { join_concept, title_concept } from "./concepts";
import type { BookStore } from "./book-store";
import { book_hints, from_graph, from_outline, printed_locations, type BookSnapshot, type BookIdentity,
	type BookDelta, type Location, type Printed } from "./textbook";
import type { Bookmark } from "./outline";
import type { PdfReadDocument } from "./lookup";

export function page_labels(Labels:unknown,Pages:number):Printed[]
{
	if(!Array.isArray(Labels) || Labels.length!==Pages) { return []; }
	return Labels.flatMap((T,I)=>typeof T==="string" && /^[1-9]\d{0,5}$/.test(T) ? [{Actual:I+1,Number:Number(T)}] : []);
}

function completed(User:ChatMessage, Answer:ChatMessage, Book:BookIdentity)
{
	if(User.Role!=="user" || !User.TurnId || Answer.Role!=="assistant" || Answer.TurnId!==User.TurnId ||
		Answer.CompletionStatus!=="completed" || Answer.Phase==="commentary" || Answer.ArchivedOnly || User.Task ||
		Answer.BackendResult && Answer.BackendResult.Status!=="completed" ||
		User.Reading?.PdfVersion!==Book.Version || User.CompletionStatus && User.CompletionStatus!=="completed") { return false; }
	return true;
}

// Called only on explicit request from the local criteria editor. The
// returned suggestion does not enter book_hints or an automatic merge.
export function suggested_conditions(Messages:readonly ChatMessage[],Book:BookIdentity,L:Location)
{
	const Users=new Map(Messages.filter(M=>M.Role==="user"&&M.TurnId).map(M=>[M.TurnId,M]));
	for(let I=Messages.length-1;I>=0;I--)
	{
		const M=Messages[I],U=M.Role==="assistant" && M.TurnId && Users.get(M.TurnId);
		if(!U || !completed(U,M,Book) || !M.Text.includes('"requires"')) { continue; }
		const Link=math_navigation(M.Text,U,U.Sources??[]).Links.get(L.Label);
		const R=Link?.Ref;
		if(Link?.Requires && R?.Kind==="pdf" && R.Page===L.Page && R.Version===Book.Version &&
			R.PathExact && R.Purpose==="read" && R.VersionKind==="pdf-bytes" && (R.CurrentPath??R.Path)===Book.Path)
		{ return Link.Requires; }
	}
}

export function message_index(User:ChatMessage, Answer:ChatMessage, Book:BookIdentity):BookDelta
{
	if(!completed(User,Answer,Book)) { return {}; }
	const Graph=math_navigation(Answer.Text,User,User.Sources??[]);
	// Older, grounded replies often spell out a title after a theorem number.
	// Import only that parenthetical name, never a sentence or a code block.
	if(Graph.Links.size)
	{
		let Fence="";
		for(const Line of Answer.Text.split("\n"))
		{
			const Mark=/^\s*(?:>\s*)*([~\x60]{3,})/.exec(Line)?.[1];
			if(Mark) { Fence=!Fence?Mark:Mark.startsWith(Fence)?"":Fence; continue; }
			if(Fence || Line.length>3200 || !/[（(]/.test(Line)) { continue; }
			for(const T of math_tokens(Line))
			{
				const Link=Graph.Links.get(T.Label);
				if(!Link || !/^\s*[（(]/.test(Line.slice(T.At+T.Raw.length))) { continue; }
				const C=title_concept(Line.slice(T.At),T.Label);
				if(C) { Link.Concept=join_concept(Link.Concept,C); }
			}
		}
	}
	return from_graph(Graph,Book);
}

// A turn holds one immutable book lease and a small write set. Only its
// completed answer commits the observations. Resetting a book revokes leases.
export class BookTurn
{
	private Snapshot?:BookSnapshot;
	private Started=false;
	private Pending:BookDelta={};
	private Saved=false;
	constructor(private Storage:BookStore, private Scope:string, private Path:string, private Warn:(Reason:string)=>void) {}
	async start(D:PdfReadDocument, Check:()=>void)
	{
		if(this.Started) { return; }
		this.Started=true;
		try
		{
			this.Snapshot=await this.Storage.read({Scope:this.Scope,Path:this.Path,Version:D.Version,Pages:D.Pages,Stamp:D.Stamp});
		}
		catch { this.Warn("此设备暂时无法使用教材索引，本轮仍可按需阅读"); }
		Check();
		if(this.data && !this.data.PageLabels.length && D.labels)
		{
			const Labels=await D.labels();Check();
			if(Labels.length && this.data) { this.Pending.PageLabels=Labels; this.data.PageLabels=Labels; }
		}
	}
	private get data()
	{
		return this.Snapshot && !this.Snapshot.Paused && this.Storage.current(this.Snapshot) ? this.Snapshot.Data : undefined;
	}
	get locations():Location[] { return this.data?.Locations??[]; }
	hints(Page:number)
	{
		const Data=this.data;
		if(!Data) { return; }
		const Hint=book_hints(Data,Page);
		return Hint.entries.length || Hint.printed || Hint.confirmed.length ? Hint : undefined;
	}
	query(Page:number,Query?:string,Printed?:number)
	{
		const Data=this.data;
		if(!Data) { return {available:false,note:"没有可用的本机索引，可用 outline、locate 或 search。"}; }
		const Term=Query?.replace(/\s+/g,"").toLowerCase();
		const Chapters=Data.Chapters.filter(C=>!Term || C.Title.replace(/\s+/g,"").toLowerCase().includes(Term)).slice(0,12).map(C=>({title:C.Title,page:C.Page}));
		return {available:true,...book_hints(Data,Page,Query),chapters:Chapters,
			mapping:Printed?printed_locations(Data,Printed).slice(0,12):undefined,
			note:"同一版本的定位线索，不等于本轮已读。编号重复时核对章节；估算的书内页码须查原页。"};
	}
	outline(Rows:Bookmark[])
	{
		if(!this.data) { return; }
		const Delta=from_outline(Rows);
		(this.Pending.Chapters??=[]).push(...Delta.Chapters!);
		(this.Pending.Locations??=[]).push(...Delta.Locations!);
	}
	excerpt(Page:number,Text:string,Offset:number)
	{
		if(!this.data) { return; }
		for(const Line of Text.split("\n").slice(Offset?1:0))
		{
			const Label=heading_label(Line);
			if(Label) { (this.Pending.Locations??=[]).push({Label,Page,Via:"text",Concept:title_concept(Line,Label)}); }
		}
	}
	async complete(User:ChatMessage,Answer:ChatMessage)
	{
		const S=this.Snapshot;
		if(!S || !this.data || this.Saved || Answer.CompletionStatus!=="completed" || Answer.ArchivedOnly ||
			!User.TurnId || User.TurnId!==Answer.TurnId || User.Reading?.PdfVersion!==S.Version) { return; }
		this.Saved=true;
		try
		{
			const Delta=message_index(User,Answer,S);
			this.Pending.Links=Delta.Links;
			if(Delta.Locations?.length) { (this.Pending.Locations??=[]).push(...Delta.Locations); }
			if(Object.values(this.Pending).some(V=>V?.length)) { await this.Storage.merge(S,this.Pending); }
		}
		catch { if(this.Storage.current(S)) { this.Warn("教材索引未保存，原回答和来源仍可用"); } }
	}
}
