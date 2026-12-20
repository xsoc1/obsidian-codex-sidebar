import type { ChatMessage } from "../history";
import { valid_log } from "../reading-log";
import type { SourceReference } from "../sources";

// Only this turn's positive host receipts are actionable. An inherited quote,
// an attachment, an empty search or a number typed by the model isn't a read.
export function returned_pages(User:ChatMessage, Refs:readonly SourceReference[]):Map<number,SourceReference>
{
	const Pages=new Map<number,SourceReference>(), Log=User.Reading;
	if(User.Role!=="user" || !valid_log(Log) || Log.Mode!=="local" || !Log.PdfVersion) { return Pages; }
	const Pdf=Refs.filter(R=>R.Kind==="pdf");
	if(Pdf.some(R=>R.Path!==Pdf[0].Path || R.Version!==Log.PdfVersion || (R.CurrentPath??R.Path)!==(Pdf[0].CurrentPath??Pdf[0].Path))) { return Pages; }
	const Texts=new Set<number>(), Images=new Set<number>(), Crops=new Set<number>(),Tracked=new Set<string>();
	for(const E of Log.Entries)
	{
		if(E.Outcome!=="returned") { continue; }
		if(E.Kind==="pdf-search" && !E.Outline && !E.Locator && Array.isArray(E.Hits)) { E.Hits.slice(0,4).forEach(P=>Texts.add(P)); }
		if(E.Kind==="pdf-text" && E.Page) { Texts.add(E.Page); }
		if(E.Kind==="pdf-image" && E.Page) { (E.Partial?Crops:Images).add(E.Page); }
		if(E.Kind==="pdf-image" && E.Track && E.Partial && E.Ref) { Tracked.add(E.Ref); }
	}
	for(const R of Pdf)
	{
		if(R.Purpose!=="read" || R.Host!==(Log.Via==="api"?"client-snapshot":"desktop-read") || !R.PathExact || R.VersionKind!=="pdf-bytes" ||
			!R.Page || !Number.isSafeInteger(R.Page) || !(R.ImageKind==="page" ? Images : R.ImageKind==="region" ? Crops : Texts).has(R.Page) ||
			!User.Sources?.some(S=>S.Id===R.Id && S.Purpose==="read" && S.Host===R.Host && S.Version===R.Version && S.Path===R.Path && S.Page===R.Page)) { continue; }
		const Old=Pages.get(R.Page);
		if(!Old || R.ImageKind==="page" || R.ImageKind==="region" && (!Old.ImageKind || Old.ImageKind==="region" && Tracked.has(R.Id))) { Pages.set(R.Page,R); }
	}
	return Pages;
}

// A range is evidence only when the host returned *every* page in it.
// Never expand a pair of model-supplied numbers into unverified file access.
export function cited_pages(Pages:ReadonlyMap<number,SourceReference>, First:number, Last=First):SourceReference[]
{
	if(!Number.isSafeInteger(First) || !Number.isSafeInteger(Last) || First<1 || Last<First || Last>10000 || Last-First>=Pages.size) { return []; }
	const Found:SourceReference[]=[];
	for(let Page=First;Page<=Last;Page++)
	{
		const Ref=Pages.get(Page);
		if(!Ref) { return []; }
		Found.push(Ref);
	}
	return Found;
}

export function bind_pdf_pages(Root:HTMLElement, User:ChatMessage, Refs:readonly SourceReference[],
	Preview:(Ref:SourceReference, Trigger:HTMLElement, Range?:readonly SourceReference[])=>void):void
{
	const Pages=returned_pages(User,Refs), Linked=new Set<string>();
	if(!Pages.size) { return; }
	// Preserve the original Markdown, textContent, block markers and selection.
	// Do not parse arbitrary addresses or use a page from an unrelated document.
	const Doc=Root.ownerDocument, Walker=Doc.createTreeWalker(Root,4 /* SHOW_TEXT */);
	const Nodes:Text[]=[];
	while(Walker.nextNode())
	{
		const T=Walker.currentNode as Text;
		if(!T.data.includes("PDF") || T.parentElement?.closest("a,button,code,pre,svg,math,mjx-container,.math,.internal-embed,[role=button],[contenteditable],[hidden]")) { continue; }
		Nodes.push(T);
	}
	for(const T of Nodes)
	{
		let Start=0;
		const Replacements:Node[]=[];
		for(const M of T.data.matchAll(/\bPDF[ \u00a0]*第[ \u00a0]*([1-9]\d{0,4})(?:[ \u00a0]*[-–—~～至到][ \u00a0]*([1-9]\d{0,4}))?[ \u00a0]*页/g))
		{
			const First=Number(M[1]), Last=Number(M[2]??M[1]), Key=First+":"+Last;
			if(Linked.has(Key)) { continue; }
			const Group=cited_pages(Pages,First,Last);
			if(!Group.length) { continue; }
			Linked.add(Key);
			const Link=Doc.createElement("span");
			Link.textContent=M[0];Link.className="codex-read-page-link";Link.tabIndex=0;
			Link.setAttribute("role","button");Link.setAttribute("aria-haspopup","dialog");
			const Open=()=>Preview(Group[0],Link,Group.length>1?Group:undefined);
			Link.addEventListener("click",()=>{
				const Selection=Doc.getSelection();
				if(Selection && !Selection.isCollapsed && Selection.containsNode(Link,true)) { return; }
				Open();
			});
			Link.addEventListener("keydown",E=>{
				if(!E.isComposing && (E.key==="Enter" || E.key===" ")) { E.preventDefault();E.stopPropagation();Open(); }
			});
			Replacements.push(Doc.createTextNode(T.data.slice(Start,M.index)),Link);
			Start=M.index+M[0].length;
		}
		if(Replacements.length) { T.replaceWith(...Replacements,Doc.createTextNode(T.data.slice(Start))); }
	}
}
