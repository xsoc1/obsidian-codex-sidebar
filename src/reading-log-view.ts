import { Notice } from "obsidian";
import type { ChatMessage } from "./history";
import type { SourceReference } from "./sources";
import { pdf_focus } from "./pdf/lookup";
import { pdf_spot_label } from "./pdf/reading-spot";
import { entry_text, reading_summary, valid_log } from "./reading-log";
import { error_text } from "./ui-helpers";

export interface PageDraft { Path:string; Page:number; Version?:string }

// A page number in tool arguments or in model prose is never an attachment target.
export function page_draft(User:ChatMessage):PageDraft | null
{
	if(User.Role!=="user" || !valid_log(User.Reading)) { return null; }
	try
	{
		const Focus=pdf_focus(User);
		if(!Focus || !Number.isSafeInteger(Focus.Page) || Focus.Page<1 || Focus.Page>10000) { return null; }
		const {Path,Page,Version}=Focus, Log=User.Reading;
		if(Version && Log.PdfVersion && Version!==Log.PdfVersion) { return null; }
		if(Log.Entries.some(E=>E.Kind.startsWith("pdf-") && (E.Outcome==="stale" ||
			E.Kind==="pdf-image" && !E.Partial && E.Page===Page && E.Outcome==="returned"))) { return null; }
		if((User.Context ?? User.Task?.Source)?.Pdf?.Pages.some(P=>P.Number===Page && P.Kind!=="region")) { return null; }
		return {Path,Page,Version:Version??Log.PdfVersion};
	}
	catch { return null; }
}

export function reading_details(User:ChatMessage | undefined, Refs:readonly SourceReference[], Attach:(Target:PageDraft)=>Promise<void>)
{
	const Log=User?.Reading;
	if(!User || !valid_log(Log)) { return; } // Never reconstruct attempts from legacy citations.
	const C=User.Context ?? User.Task?.Source;
	let Focus:ReturnType<typeof pdf_focus>=null;
	try { Focus=pdf_focus(User); } catch { /* old or unavailable origin */ }
	const Pdf=!!Focus || !!C?.Path?.toLowerCase().endsWith(".pdf");
	if(!Pdf && C?.Mapping!=="仅位置" && !Log.Entries.length) { return; }
	const Page=Focus?.Page, Target=Pdf ? page_draft(User) : null;
	const Start=C?.Mapping==="仅位置" ? "仅位置" : C?.PdfTarget?.Kind==="text" ? "文字选区" :
		C?.Pdf ? "已附图" : C ? C.Kind : User.Quote ? "回答引用" : "";
	const From=[Page ? "第 "+Page+" 页" : "",pdf_spot_label(Focus?.View),Start].filter(Boolean).join(" · ");
	return {
		Summary:reading_summary(Log,Pdf),
		Render(Details:HTMLElement)
		{
			const Root=Details.createDiv({cls:"codex-reading-log"});
			if(From) { Root.createDiv({text:"提问时："+From}); }
			if(Log.Via==="api") { Root.createDiv({text:"API 直连 · 本设备按请求提供材料"}); }
			if(Log.Omitted) { Root.createDiv({text:"省略较早的 "+Log.Omitted+" 次工具调用"}); }
			for(const Entry of Log.Entries)
			{
				const Row=Root.createDiv({cls:"codex-read-entry",text:entry_text(Entry,Refs)});
				Row.dataset.outcome=Entry.Outcome==="returned"?"returned":"other";
			}
			if(Log.Mode==="snapshot" && C?.Mapping==="仅位置") { Root.createDiv({text:"此连接不能从位置自动读取正文。"}); }
			if(!Target) { return; }
			const B=Root.createEl("button",{type:"button",text:(Target.Version?"将":"将当前版本的")+"第 "+Target.Page+" 页附到草稿"});
			B.addEventListener("click",()=>{
				if(B.disabled) { return; }
				B.disabled=true;
				void Attach(Target).catch(E=>new Notice(error_text(E))).finally(()=>{B.disabled=false;});
			});
		}
	};
}
