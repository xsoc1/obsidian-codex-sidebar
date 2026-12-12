import type { ChatSession } from "../sessions";
import type { StateFiles } from "./state-store";
import { content_digest } from "../sync/types";
import { rename_sources, safe_source_path } from "../sources";
import type { ChatMessage } from "../history";

export interface PageRef { Key: string; Digest: string; Count: number; }
export const SessionPageSize = 128;
const Layout = "session-pages-1";
// Each adapter writes only its own slots. One buffer is sufficient during
// the first save; subsequent writes alternate without touching the live slot.
const Owners = new WeakMap<StateFiles, Map<string,string[]>>();
async function stage_part(Files:StateFiles, Path:string, Group:string, Raw:string, Count:number, Previous?:PageRef):Promise<PageRef>
{
	const Digest = await content_digest(Raw);
	if(Previous?.Digest===Digest) { return Previous; }
	let Store=Owners.get(Files);
	if(!Store) { Store=new Map(); Owners.set(Files,Store); }
	const Name=JSON.stringify([Path,Group]);
	let Pair=Store.get(Name);
	if(!Pair) { Pair=[crypto.randomUUID(),crypto.randomUUID()]; Store.set(Name,Pair); }
	const Key=Pair[0]===Previous?.Key ? Pair[1] : Pair[0], Target=page_path(Path,Key);
	await Files.write(Target,Raw);
	if(await Files.read(Target)!==Raw) { throw Error("会话分页写入后读回不一致，原索引保留"); }
	return {Key,Digest,Count};
}

function navigation_paths(Session:ChatSession): string[]
{
	const Paths = new Set<string>();
	for(const M of Session.Messages)
	{
		for(const R of M.Sources ?? []) { Paths.add(R.CurrentPath ?? R.Path); }
		for(const R of M.Quote?.SourceReferences ?? []) { Paths.add(R.CurrentPath ?? R.Path); }
	}
	return [...Paths].filter(P=>typeof P==="string");
}

export function rename_history(Session: ChatSession, Old: string, Next:string): boolean
{
	const Matches = (P:string) => P === Old || P.startsWith(Old + "/");
	if(Old === Next) { return false; }
	if(Session.StoredPages)
	{
		// The small directory contains navigation paths, not source text.
		// Never append an unrelated vault move to every unloaded session.
		if(Session.StoredSourcePaths && !Session.StoredSourcePaths.some(Matches)) { return false; }
		safe_source_path(Next);
		Session.StoredSourcePaths = Session.StoredSourcePaths?.map(P=>Matches(P) ? Next + P.slice(Old.length) : P);
		(Session.PendingSourceMoves ??= []).push([Old,Next]);
		return true;
	}
	let Changed = false;
	for(const Message of Session.Messages)
	{
		if(Message.Sources?.some(R=>Matches(R.CurrentPath ?? R.Path)))
		{
			Message.Sources=rename_sources(Message.Sources,Old,Next); Changed=true;
		}
		if(Message.Quote?.SourceReferences?.some(R=>Matches(R.CurrentPath ?? R.Path)))
		{
			Message.Quote.SourceReferences=rename_sources(Message.Quote.SourceReferences,Old,Next); Changed=true;
		}
	}
	return Changed;
}

const Warming = new WeakMap<ChatSession, Promise<void>>();
const SizeThreshold = 1024;
export function is_index(Value: any): boolean { return Value?.SchemaVersion === 3 && Value?.StorageLayout === Layout; }
export function validate_index(Value: any): void
{
	if(!is_index(Value) || !Array.isArray(Value.Sessions)) { throw Error("未知会话索引格式，保留原数据"); }
	const Seen = new Set<string>();
	if(Value.OperationPages!==undefined)
	{
		if(!Array.isArray(Value.OperationPages) || !Value.Sync || !Array.isArray(Value.Sync.Operations) || Value.Sync.Operations.length) { throw Error("操作索引不完整"); }
		for(const P of Value.OperationPages)
		{
			if(!P || !/^[a-f0-9-]{36}$/.test(P.Key) || Seen.has(P.Key) || !/^[a-f0-9]{64}$/.test(P.Digest) || !Number.isInteger(P.Count) || P.Count < 1 || P.Count > 32) { throw Error("操作分页无效"); }
			Seen.add(P.Key);
		}
	}
	for(const S of Value.Sessions)
	{
		if(S?.StoredSourcePaths !== undefined && (!Array.isArray(S.StoredSourcePaths) || !S.StoredSourcePaths.every((P:unknown)=>typeof P==="string"))) { throw Error("会话来源目录无效"); }
		if(S?.PendingSourceMoves !== undefined && (!Array.isArray(S.PendingSourceMoves) || S.PendingSourceMoves.some((M:unknown)=>!Array.isArray(M) || M.length!==2 || !M.every(Path=>typeof Path==="string")))) { throw Error("待更新的来源路径记录不完整"); }
		if(!S || !Array.isArray(S.Messages) || S.Messages.length || !Array.isArray(S.StoredPages)) { throw Error("会话索引不完整"); }
		for(const P of S.StoredPages)
		{
			if(!P || !/^[a-f0-9-]{36}$/.test(P.Key) || Seen.has(P.Key) || !/^[a-f0-9]{64}$/.test(P.Digest) || !Number.isInteger(P.Count) || P.Count < 1 || P.Count > SessionPageSize) { throw Error("会话分页标识无效或重复"); }
			Seen.add(P.Key);
		}
	}
}
export function should_page(Data: any, Length: number): boolean
{
	if(Length >= 1024 * 1024) { return true; }
	let Count = 0;
	for(const S of Data.Sessions)
	{
		if(S.StoredPages || (Count += S.Messages.length) >= SizeThreshold) { return true; }
	}
	return false;
}

function page_path(Path: string, Key: string): string
{
	if(typeof Key !== "string" || !/^[a-f0-9-]{36}$/.test(Key)) { throw Error("无效的会话分页标识"); }
	return Path + ".part-" + Key + ".json";
}
async function read_page(Files: StateFiles, Path: string, Id: string, Index: number, Ref: PageRef): Promise<ChatMessage[]>
{
	const Raw = await Files.read(page_path(Path,Ref.Key));
	if(!Raw || await content_digest(Raw) !== Ref.Digest) { throw Error("会话分页缺失或内容变化，请保留原文件，不按空历史继续"); }
	const Page = JSON.parse(Raw);
	if(Page.Version !== 1 || Page.Id !== Id || Page.Index !== Index || !Array.isArray(Page.Messages) || Page.Messages.length !== Ref.Count)
	{ throw Error("会话分页与索引身份不符"); }
	return Page.Messages;
}
export async function hydrate_session(Files: StateFiles, Path: string, Session?: ChatSession): Promise<void>
{
	if(!Session?.StoredPages) { return; }
	const Pending = Warming.get(Session);
	if(Pending) { return Pending; }
	const Refs = Session.StoredPages;
	const Work = (async () =>
	{
		const Messages: ChatMessage[] = [], Seen = new Set<string>();
		for(let I=0; I<Refs.length; I+=4)
		{
			const Pages = await Promise.all(Refs.slice(I,I+4).map((P,J)=>read_page(Files,Path,Session.Id,I+J,P)));
			for(const Page of Pages)
			{
				for(const M of Page)
				{
					if(!M || typeof M.Id !== "string" || !M.Id || Seen.has(M.Id) || !["user","assistant","reasoning","system"].includes(M.Role) || typeof M.Text !== "string") { throw Error("会话分页包含无效或重复消息"); }
					Seen.add(M.Id); Messages.push(M);
				}
			}
		}
		if(Session.StoredPages !== Refs || Session.Messages.length) { throw Error("加载期间会话已改变，未覆盖现有正文"); }
		const Next = { ...Session, StoredPages:undefined, Messages };
		for(const [Old,Path] of Session.PendingSourceMoves ?? []) { rename_history(Next,Old,Path); }
		Session.Messages = Messages;
		delete Session.StoredPages;
		delete Session.StoredSourcePaths;
		delete Session.PendingSourceMoves;
	})();
	Warming.set(Session,Work);
	try { await Work; } finally { Warming.delete(Session); }
}
export async function hydrate_matching(Files: StateFiles, Path: string, Sessions: ChatSession[], Match: (S:ChatSession)=>boolean): Promise<void>
{
	const Cold = Sessions.filter(S => S.StoredPages && Match(S));
	for(let I=0; I<Cold.length; I+=4) { await Promise.all(Cold.slice(I,I+4).map(S=>hydrate_session(Files,Path,S))); }
}

export async function pack_state(Files: StateFiles, Path: string, Data: any, Previous: any)
{
	const Prior = new Map<string,ChatSession>((Previous?.Sessions ?? []).map((S:ChatSession) => [S.Id, S]));
	const Sessions: ChatSession[] = [];
	for(const S of Data.Sessions as ChatSession[])
	{
		const Old = Prior.get(S.Id)?.StoredPages;
		if(S.StoredPages)
		{
			if(S.Messages.length || !Old || JSON.stringify(S.StoredPages) !== JSON.stringify(Old)) { throw Error("未加载的历史引用发生变化，拒绝写入"); }
			Sessions.push(S); continue;
		}
		const StoredPages: PageRef[] = [];
		for(let Offset=0; Offset<S.Messages.length; Offset+=SessionPageSize)
		{
			const Index = StoredPages.length, Messages = S.Messages.slice(Offset,Offset+SessionPageSize);
			const Raw = JSON.stringify({ Version:1, Id:S.Id, Index, Messages });
			StoredPages.push(await stage_part(Files,Path,JSON.stringify([S.Id,Index]),Raw,Messages.length,Old?.[Index]));
		}
		Sessions.push({...S, Messages:[], StoredPages, StoredSourcePaths:navigation_paths(S)});
	}
	const Packed = {...Data, SchemaVersion:3, StorageLayout:Layout, Sessions};
	// Keep the operation journal complete, but do not rewrite large immutable
	// requests and results each time the newest operation changes.
	if(Data.Sync?.Operations.length)
	{
		const Pages: PageRef[]=[];
		for(let I=0; I<Data.Sync.Operations.length; I+=32)
		{
			const Entries=Data.Sync.Operations.slice(I,I+32);
			const Raw=JSON.stringify({Version:1,Scope:Data.Sync.Scope,Offset:I,Entries});
			Pages.push(await stage_part(Files,Path,"operations:"+I,Raw,Entries.length,Previous?.OperationPages?.[Pages.length]));
		}
		Packed.OperationPages=Pages;
		Packed.Sync={...Data.Sync, Operations:[]};
	}
	return Packed;
}

// The transactional head points to a sealed session directory. Cursor moves and
// in-flight fragments commit only the head; ordinary barriers fold them back.
interface Fragment { SessionId: string; Position: number; Message: ChatMessage; }
export interface StateHead
{
	SchemaVersion: 3;
	StorageLayout: "session-head-1";
	Key: string;
	Digest: string;
	ActiveId: string;
	Fragments: Fragment[];
	Controls?: { Model:string; Effort:string; Fast:boolean; Speed?:"ultrafast" };
	Usage?: { Id: string; Value: ChatSession["Usage"] }[];
}
export function is_head(Value: any): Value is StateHead
{
	return Value?.SchemaVersion===3 && Value.StorageLayout==="session-head-1";
}
export function validate_head(Head: StateHead): void
{
	if(!/^[0-9a-f-]{36}$/.test(Head.Key) || !/^[0-9a-f]{64}$/.test(Head.Digest) || typeof Head.ActiveId!=="string" || !Array.isArray(Head.Fragments)) { throw Error("会话目录引用无效"); }
	if(Head.Usage !== undefined && (!Array.isArray(Head.Usage) || Head.Usage.some(U=>!U || typeof U.Id !== "string"))) { throw Error("上下文统计引用无效"); }
	const C = Head.Controls;
	if(C !== undefined && (!C || typeof C.Model !== "string" || typeof C.Effort !== "string" || typeof C.Fast !== "boolean" || (C.Speed !== undefined && C.Speed !== "ultrafast"))) { throw Error("会话模型选择无效"); }
	for(const F of Head.Fragments)
	{
		const M = F?.Message;
		if(!M || !M.Id || typeof M.Id!=="string" || typeof M.Text!=="string" || M.CompletionStatus || !["assistant","reasoning"].includes(M.Role) || !Number.isSafeInteger(F.Position) || F.Position<0 || typeof F.SessionId!=="string") { throw Error("会话增量记录无效"); }
	}
}
export async function seal_index(Files: StateFiles, Path: string, Value: any, Previous?: StateHead): Promise<StateHead>
{
	const Old = Previous ? {Key:Previous.Key,Digest:Previous.Digest,Count:1} : undefined;
	const {Key,Digest}=await stage_part(Files,Path,"directory",JSON.stringify(Value),1,Old);
	return { SchemaVersion:3, StorageLayout:"session-head-1", Key, Digest, ActiveId:Value.ActiveId, Fragments:[] };
}
export async function open_index(Files: StateFiles, Path:string, Head:StateHead, Expand = true)
{
	validate_head(Head);
	const Raw = await Files.read(page_path(Path,Head.Key));
	if(!Raw || await content_digest(Raw)!==Head.Digest) { throw Error("会话目录缺失或已变化，未按空历史启动"); }
	const Data = JSON.parse(Raw);
	validate_index(Data);
	const ById = new Map<string, ChatSession>(Data.Sessions.map((S:ChatSession)=>[S.Id,S]));
	if(!ById.has(Head.ActiveId)) { throw Error("当前会话不在目录中"); }
	Data.ActiveId = Head.ActiveId;
	if(!Expand) { return Data; }
	if(Head.Controls)
	{
		const {Model,Effort,Fast,Speed}=Head.Controls;
		Object.assign(Data.Settings,{Model,Effort,Fast});
		if(Speed) { Data.Settings.Speed=Speed; } else { delete Data.Settings.Speed; }
	}
	for(const U of Head.Usage ?? [])
	{
		const S=ById.get(U.Id);
		if(!S) { throw Error("上下文统计缺少所属会话"); }
		S.Usage=U.Value;
	}
	if(Data.OperationPages)
	{
		for(const Ref of Data.OperationPages as PageRef[])
		{
			const Bytes=await Files.read(page_path(Path,Ref.Key));
			if(!Bytes || await content_digest(Bytes)!==Ref.Digest) { throw Error("操作凭证分页缺失或损坏，原始记录保留"); }
			const Page=JSON.parse(Bytes);
			if(Page.Version!==1 || Page.Scope!==Data.Sync.Scope || Page.Offset!==Data.Sync.Operations.length || !Array.isArray(Page.Entries) || Page.Entries.length!==Ref.Count) { throw Error("操作分页身份错误"); }
			Data.Sync.Operations.push(...Page.Entries);
		}
		delete Data.OperationPages;
	}
	for(const F of Head.Fragments.sort((A,B)=>A.Position-B.Position))
	{
		const S = ById.get(F.SessionId);
		if(!S || Data.DeletedSessionIds?.includes(S.Id) || Data.DeletedMessages?.some((D:{SessionId:string;MessageId:string})=>D.SessionId===S.Id && D.MessageId===F.Message.Id)) { throw Error("增量引用的会话或消息不存在"); }
		await hydrate_session(Files,Path,S);
		const M = F.Message, I = S.Messages.findIndex(V=>V.Id===M.Id);
		if(I===-1) { S.Messages.push(M); }
		else
		{
			const Old = S.Messages[I];
			if(Old.TurnId!==M.TurnId || Old.Role!==M.Role) { throw Error("流式正文与已保存消息身份不一致"); }
			if(!Old.CompletionStatus) { S.Messages[I] = M; }
		}
	}
	return Data;
}
