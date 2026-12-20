import type { ChatMessage } from "./history";
import type { SourceReference } from "./sources";

// A host receipt is not a citation or a model acknowledgement. Only the
// existing versioned Sources can authorize navigation. No query, data URI,
// error string, document text or new file path belongs in this log.
export type ReadKind = "pdf-text" | "pdf-image" | "pdf-search" | "note" | "search" | "lookup" | "history";
type ReadOutcome = "returned" | "empty" | "miss" | "limit" | "no-vision" | "stale" | "cancelled" | "failed";
export interface ReadEntry
{
	Kind: ReadKind;
	Outcome: ReadOutcome;
	Page?: number;
	Hits?: number[];
	Empty?: number[];
	Partial?: boolean;
	Column?:"left"|"right";
	ObjectKind?:import("./pdf/object-layout").ObjectKind;
	Nearby?:boolean;
	Track?:import("./pdf/track").TrackDirection;
	// Directory lookups are a form of PDF search, but never return text hits.
	Outline?: boolean;
	WithOutline?:boolean;
	Locator?: boolean;
	Index?: boolean;
	More?: boolean;
	Ref?: string;
	Marks?:{Label:string;Line:number}[];
}
export interface ReadingLog
{
	schemaVersion: 1;
	Mode: "local" | "snapshot";
	Via?:"api";
	Entries: ReadEntry[];
	PdfVersion?: string;
	Omitted?: number;
}
// Bound the visible receipt history, not the set of pages a turn may request.
const max_entries=(Log:ReadingLog)=>Log.PdfVersion ? 64 : 24;
export function valid_log(Log: ReadingLog | undefined): Log is ReadingLog
{
	return !!Log && Log.schemaVersion===1 && ["local","snapshot"].includes(Log.Mode) &&
		Array.isArray(Log.Entries) && Log.Entries.length<=max_entries(Log) &&
		Log.Entries.every(E=>E && typeof E.Kind==="string" && Object.hasOwn(Labels,E.Kind) && typeof E.Outcome==="string") &&
		(Log.Omitted===undefined || Number.isSafeInteger(Log.Omitted) && Log.Omitted>=0) &&
		(Log.PdfVersion===undefined || typeof Log.PdfVersion==="string" && /^[0-9a-f]{64}$/.test(Log.PdfVersion));
}
export function record_read(User: ChatMessage, Entry: ReadEntry, Version?: string): void
{
	const Log=User.Reading;
	if(!valid_log(Log) || User.Role!=="user" || User.CompletionStatus) { return; }
	const Next={...Log,Entries:[...Log.Entries,Entry]};
	if(Version && !Next.PdfVersion && /^[0-9a-f]{64}$/.test(Version)) { Next.PdfVersion=Version; }
	if(Next.Entries.length>max_entries(Next))
	{
		Next.Entries.shift(); Next.Omitted=(Next.Omitted??0)+1;
	}
	User.Reading=Next;
}

export function read_failure(Kind: ReadKind, ErrorValue: unknown, Page?: number): ReadEntry
{
	const Reason=ErrorValue instanceof Error ? ErrorValue.message : String(ErrorValue);
	const Outcome = /不支持图像/.test(Reason) ? "no-vision" : /额度|上限|预算/.test(Reason) ? "limit" :
		/已变化|有变化|版本不|已过期/.test(Reason) ? "stale" : /取消|已结束/.test(Reason) ? "cancelled" : "failed";
	return {Kind,Outcome,...(Page && Number.isSafeInteger(Page) && Page>0 && Page<=10000 ? {Page} : {})};
}

export function note_receipt(Args:unknown, Result:{success:boolean;contentItems:{text:string}[]}, Ref:SourceReference|null):ReadEntry
{
	const Command=(Args as {command?:string})?.command;
	const Kind=Command==="read" ? "note" : Command==="search" || Command==="search:context" ? "search" : "lookup";
	const Output=Result.contentItems[0]?.text??"";
	if(!Result.success) { return read_failure(Kind,Output); }
	if(Kind==="note")
	{
		try
		{
			const Page=JSON.parse(Output);
			if(typeof Page.text!=="string") { return {Kind,Outcome:"failed"}; }
			return {Kind,Outcome:Page.text.trim()?"returned":"empty",Partial:Ref?.Truncated??!!Page.truncated,...(Ref?{Ref:Ref.Id}:{})};
		}
		catch { return {Kind,Outcome:"failed"}; }
	}
	if(Kind==="search" && (!Output.trim() || /^\[\s*\]$/.test(Output.trim()))) { return {Kind,Outcome:"miss"}; }
	return {Kind,Outcome:Output.trim() ? "returned" : "empty"};
}

const Labels = {"pdf-text":"文字层","pdf-image":"页图","pdf-search":"PDF 检索",note:"笔记正文",search:"笔记检索",lookup:"笔记信息",history:"历史材料"};
const Failures = {limit:"超出本轮限制", "no-vision":"模型不支持图像或能力未确认", stale:"版本已变化",cancelled:"已取消",failed:"读取失败"};
const page = (N?:number) => !!N && Number.isSafeInteger(N) && N>0 && N<=10000;
const pages = (A?:number[]) => Array.isArray(A) ? A.slice(0,32).filter(page) : [];
export function entry_text(E: ReadEntry, Refs: readonly SourceReference[]): string
{
	if(!E || !Object.hasOwn(Labels,E.Kind)) { return "无法核对的读取记录"; }
	const Prefix=page(E.Page) ? `第 ${E.Page} 页 · ` : "";
	const Title=E.Kind==="pdf-search" && E.Locator ? "数学条目" : E.Kind==="pdf-search" && E.Outline ? "PDF 目录" : E.Kind==="pdf-image" && E.Partial ? "局部图" : Labels[E.Kind];
	if(Object.hasOwn(Failures,E.Outcome)) { return Prefix+Title+"："+Failures[E.Outcome as keyof typeof Failures]; }
	if(E.Kind==="pdf-image" && E.Partial && E.Outcome==="returned")
	{
		const Labels={formula:"算式附近",statement:"条目附近",proof:"证明附近",paragraph:"段落",line:"目标行",area:""};
		const Kind=E.ObjectKind && Object.hasOwn(Labels,E.ObjectKind) ? Labels[E.ObjectKind] : "";
		const Segment=E.Track==="previous"?"前页末段":E.Track==="next"?"后页开头":E.Track==="current"?"当前推导":"";
		return Prefix+["已返回局部图",E.Column==="left"?"左栏":E.Column==="right"?"右栏":"",Segment || (E.Nearby?"含上下文":Kind),
			E.WithOutline?"含目录":""].filter(Boolean).join(" · ");
	}
	if(E.Kind==="pdf-search")
	{
		if(E.Index) { return E.Outcome==="returned"?"已查教材索引（仅定位）":"教材索引暂不可用"; }
		if(E.Locator) { return E.Outcome==="returned" ? "已找到数学条目（仅定位）" : "没有匹配的数学条目线索"; }
		if(E.Outline) { return E.Outcome==="returned" ? "已返回 PDF 目录（仅定位）" : "未找到匹配的 PDF 书签"; }
		const Hits=pages(E.Hits), Empty=pages(E.Empty);
		return (Hits.length ? "检索命中第 "+Hits.join("、")+" 页"+(E.Partial?"（含片段）":"") : E.More?"本批检索未命中":"检索未命中")+
			(Empty.length>6 ? "；"+Empty.length+" 页无文字层" : Empty.length ? "；第 "+Empty.join("、")+" 页无文字层" : "");
	}
	if(E.Outcome==="empty") { return Prefix+(E.Kind==="pdf-text"?"无文字层":Title+"为空"); }
	if(E.Outcome==="miss") { return Prefix+Title+"未命中"; }
	if(E.Outcome!=="returned") { return Prefix+"读取结果未知"; }
	const Ref=E.Ref && Refs.find(R=>R.Id===E.Ref && (R.Kind==="tool-read" || R.Purpose==="read"));
	const Note=Ref ? " · "+(Ref.CurrentPath??Ref.Path) : "";
	return Prefix+"已返回"+Title+(E.Partial?"（片段）":"")+(E.WithOutline?" · 含目录":"")+Note;
}

export function reading_summary(Log:ReadingLog, IsPdf:boolean):string
{
	if(!valid_log(Log)) { return "阅读记录不可用"; }
	if(Log.Mode==="snapshot") { return "仅用所附材料与历史"; }
	const Pdf=Log.Entries.filter(E=>E?.Kind==="pdf-text" || E?.Kind==="pdf-image" || E?.Kind==="pdf-search");
	if(IsPdf && !Pdf.length) { return Log.Omitted ? "早期记录已省略" : "未请求补读 PDF"; }
	const Last=(IsPdf?Pdf:Log.Entries).at(-1);
	if(!Last) { return "未请求补读"; }
	if(Last.Outcome!=="returned" || Last.Outline || Last.Locator) { return entry_text(Last,[]).split("；")[0]; }
	if(IsPdf && Last.Kind==="pdf-image")
	{
		const Count=new Set(Pdf.filter(E=>E.Kind==="pdf-image" && !E.Partial && E.Outcome==="returned" && page(E.Page)).map(E=>E.Page)).size;
		if(!Count) { return "已返回局部图"; }
		if(Pdf.some(E=>E.Kind==="pdf-image" && E.Partial && E.Outcome==="returned")) { return "已返回局部图与页图"; }
		return Count>1 && !Log.Omitted ? `已返回页图 · ${Count} 页` : "已返回页图";
	}
	return `${Log.Entries.length+(Log.Omitted??0)} 次补读`;
}
