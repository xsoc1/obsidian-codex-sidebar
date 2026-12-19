import type { ChatSession, SessionState } from "./sessions";

interface StagedNote { Id: string; Path: string | null; Title: string; }
interface ShelfData { version: 1; Pinned: string[]; Recent: string[]; Drafts: StagedNote[]; }
type StorageLike = Pick<Storage,"getItem"|"setItem">;
const valid_id = (Id: unknown): Id is string => typeof Id === "string" && !!Id && Id.length <= 128;

function parse(Raw: string | null): ShelfData
{
	if(Raw === null) { return { version: 1, Pinned: [], Recent: [], Drafts: [] }; }
	const Data = JSON.parse(Raw);
	if(Data?.version !== 1 || Object.keys(Data).some(K => !["version","Pinned","Recent","Drafts"].includes(K)) ||
		![Data.Pinned,Data.Recent].every(A => Array.isArray(A) && A.every(valid_id)) ||
		!Array.isArray(Data.Drafts) || !Data.Drafts.every((D: StagedNote) => valid_id(D?.Id) && typeof D.Title === "string" &&
			(D.Path === null || typeof D.Path === "string" && D.Path.length <= 1024)) ||
		new Set(Data.Drafts.map((D: StagedNote)=>D.Id)).size !== Data.Drafts.length)
	{
		throw Error("会话导航记录无法识别，已保留原数据");
	}
	return Data;
}

// This index never holds message bodies. A passive visit is memory-only. A
// draft must be discoverable after restart, before a conversation exists.
export class SessionShelf
{
	Data: ShelfData = parse(null);
	private Raw: string | null = null;
	Error = "";
	Preview: { Note: StagedNote; Session: ChatSession } | null = null;
	constructor(private readonly Storage: StorageLike, private readonly Key: string)
	{
		try { this.Raw = Storage.getItem(Key) ?? null; this.Data = parse(this.Raw); }
		catch { this.Error = "会话导航记录无法读取，原数据保留"; }
	}
	private save(Change: Partial<ShelfData>): void
	{
		if(this.Error) { throw Error(this.Error); }
		const Data = { ...this.Data, ...Change };
		if((this.Storage.getItem(this.Key) ?? null) !== this.Raw) { throw Error("另一窗口已更新会话导航，未覆盖原记录"); }
		const Raw = JSON.stringify(Data);
		this.Storage.setItem(this.Key,Raw);
		this.Raw = Raw; this.Data = Data;
	}
	stage(Id: string, Path?: string): void
	{
		const Note = this.Data.Drafts.find(D=>D.Id===Id) ??
			{Id, Path: Path ?? null, Title: Path?.split("/").at(-1)?.replace(/\.(md|pdf)$/i,"") || "新会话"};
		this.Preview = { Note, Session: { Id, Title: Note.Title, ThreadId: null, Messages: [] } };
	}
	draft(Id: string, Keep: boolean): void
	{
		const Current = this.Preview;
		if(!Current || Current.Note.Id !== Id || this.Data.Drafts.some(D=>D.Id===Id) === Keep) { return; }
		if(Keep) { this.save({Drafts:[...this.Data.Drafts,Current.Note]}); }
		else { this.remove(Id); }
	}
	move(Old: string, Next: string | null): void
	{
		// A deleted note's draft stays selectable, never bound to a future same-name file.
		const Target = Next && this.Data.Drafts.some(D=>D.Path===Next) ? null : Next;
		const move = (D: StagedNote) => D.Path === Old ? {...D,Path:Target,Title:Target?.split("/").at(-1)?.replace(/\.(md|pdf)$/i,"") ?? D.Title} : D;
		if(this.Data.Drafts.some(D=>D.Path===Old)) { this.save({Drafts:this.Data.Drafts.map(move)}); }
		if(this.Preview?.Note.Path===Old)
		{
			this.Preview.Note = move(this.Preview.Note);
			this.Preview.Session.Title = this.Preview.Note.Title;
		}
	}
	pin(Id: string): void
	{
		const Pinned = this.Data.Pinned;
		this.save({Pinned:Pinned.includes(Id) ? Pinned.filter(I=>I!==Id) : [Id,...Pinned]});
	}
	visit(Id: string): void
	{
		const { Recent, Drafts } = this.Data;
		if(Recent[0]===Id && !Drafts.some(D=>D.Id===Id)) { return; }
		this.save({Recent:[Id,...Recent.filter(I=>I!==Id)].slice(0,64), Drafts:Drafts.filter(D=>D.Id!==Id)});
	}
	remove(Id: string): void
	{
		const { Pinned, Recent, Drafts } = this.Data;
		if(Pinned.includes(Id) || Recent.includes(Id) || Drafts.some(D=>D.Id===Id))
		{
			this.save({Pinned:Pinned.filter(I=>I!==Id),Recent:Recent.filter(I=>I!==Id),Drafts:Drafts.filter(D=>D.Id!==Id)});
		}
	}
}

export function has_messages(S: ChatSession): boolean
{
	return S.Messages.length>0 || !!S.StoredPages?.some(P=>P.Count>0);
}

export function session_choices(State: SessionState, Current: ChatSession, Shelf: SessionShelf | undefined,
	Links: {Path:string;SessionId:string}[], Query: string, ShowEmpty: boolean, SavedDrafts:ReadonlySet<string>=new Set())
{
	const Search = Query.trim().toLowerCase(), Paths = new Map(Links.map(L=>[L.SessionId,L.Path]));
	const Deleted = new Set(State.DeletedSessionIds), Data = Shelf?.Data ?? parse(null);
	const Pinned = new Set(Data.Pinned), Pending = new Set(State.Sync?.Operations.filter(O=>!O.SessionDeleted && !O.MessageDeleted &&
		!["completed","failed","cancelled"].includes(O.Status)).map(O=>O.SessionId));
	const ById = new Map(State.Sessions.map(S=>[S.Id,S]));
	const Drafts = new Map(Data.Drafts.filter(D=>!ById.has(D.Id)).map(D=>[D.Id,D]));
	const Used=(State.Sync?.Operations??[]).map(O=>O.SessionId).reverse();
	const Order = new Set([...Data.Pinned,...Drafts.keys(),...SavedDrafts,...Data.Recent,Current.Id,...Used,...Array.from(ById.keys()).reverse()]);
	const Options:{Id:string;Title:string;Path?:string;Prefix:string}[]=[];
	const Counts=new Map<string,number>();
	for(const Id of Order)
	{
		const Session = ById.get(Id), Draft = Drafts.get(Id);
		const Title = Session?.Title ?? Draft?.Title ?? (Id===Current.Id ? Current.Title : undefined);
		if(Title===undefined || Deleted.has(Id)) { continue; }
		const Path = Paths.get(Id) ?? Draft?.Path ?? undefined;
		const HasDraft=!!Draft || SavedDrafts.has(Id);
		const Empty = !HasDraft && !(Session && has_messages(Session)) && State.Sync?.History?.[Id]?.Status!=="unloaded" && !Pending.has(Id);
		if(Empty && !ShowEmpty && !Search && Id!==Current.Id && !Pinned.has(Id)) { continue; }
		if(Search && ![Title,Path].some(T=>T?.toLowerCase().includes(Search))) { continue; }
		const Prefix = Pinned.has(Id) ? "★ " : HasDraft ? "草稿 · " : Empty ? (Session ? "空 · " : "当前 · ") : "";
		Options.push({Id,Title,Path,Prefix}); Counts.set(Title,(Counts.get(Title)??0)+1);
	}
	return Options.map(O=>({ Id:O.Id, Label:O.Prefix+((Counts.get(O.Title)??0)>1 && O.Path ? O.Path : O.Title) }));
}
