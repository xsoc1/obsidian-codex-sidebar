import { run_obsidian_read, ObsidianTool } from "../obsidian-tool";
import { read_history_page, HistoryReadTool } from "../history-budget";
import { PdfReadTool, pdf_focus, type PdfLookup } from "../pdf/lookup";
import { track_step, type TrackDirection } from "../pdf/track";
import { tool_read_reference, type SourceReference } from "../sources";
import type { ChatSession } from "../sessions";
import type { ChatMessage } from "../history";
import { note_receipt, read_failure, type ReadEntry } from "../reading-log";
import type { BackendHistoryResult } from "../backend-result";

export const reading_tools = new Set([PdfReadTool.name, ObsidianTool.name, HistoryReadTool.name]);

interface ReadRequest
{
	tool:string;
	arguments:unknown;
	threadId:string;
	turnId:string;
}
interface ToolOutput
{
	Result: Awaited<ReturnType<PdfLookup["run"]>>["Result"] | BackendHistoryResult;
	Entry: ReadEntry;
	Refs: SourceReference[];
	Version?: string;
}
export async function dispatch_read(
	Request:ReadRequest, User:ChatMessage, Session:ChatSession, Scope:string,
	Pdf:()=>ReturnType<PdfLookup["run"]>, Cli:()=>string, Vault:string
):Promise<ToolOutput>
{
	const Args=Request.arguments;
	try
	{
		if(Request.tool===PdfReadTool.name) { return await Pdf(); }
		if(Request.tool===HistoryReadTool.name)
		{
			const Result=await read_history_page(Session.Id,Session.Messages,Args,Scope);
			return {Result,Entry:{Kind:"history",Outcome:Result.success?"returned":"failed"},Refs:[]};
		}
		if(Request.tool!==ObsidianTool.name) { throw Error("不支持的补读工具"); }
		const Result=await run_obsidian_read(Cli(),Vault,Args);
		const Ref=tool_read_reference(Args,Result,"desktop-read");
		const Entry=note_receipt(Args,Result,Ref);
		return {Result,Entry,Refs:Ref && Entry.Outcome==="returned" ? [Ref] : []};
	}
	catch(E)
	{
		const Result={success:false,contentItems:[{type:"inputText",text:E instanceof Error?E.message:String(E)}]};
		const Action=(Args as {action?:string})?.action;
		const Kind=Action==="image" || Action==="focus" || Action==="nearby" || Action==="track"?"pdf-image":
			Action==="search" || Action==="outline" || Action==="locate" || Action==="index"?"pdf-search":"pdf-text";
		let Page=(Args as {page?:number})?.page;
		if(Request.tool===PdfReadTool.name && Page===undefined && Kind!=="pdf-search")
		{
			try {
				Page=pdf_focus(User)?.Page;
				if(Action==="track" && Page) { Page+=track_step((Args as {direction?:TrackDirection}).direction); }
			} catch { /* No verified page. */ }
		}
		const Entry = Request.tool===PdfReadTool.name ? read_failure(Kind,E,Page) :
			Request.tool===HistoryReadTool.name ? read_failure("history",E) : note_receipt(Args,Result,null);
		if(Request.tool===PdfReadTool.name && Action==="outline") { Entry.Outline=true; }
		if(Request.tool===PdfReadTool.name && Action==="locate") { Entry.Locator=true; }
		if(Request.tool===PdfReadTool.name && (Action==="focus" || Action==="nearby" || Action==="track")) { Entry.Partial=true; }
		return {Result,Entry,Refs:[]};
	}
}
