import type { ChatMessage } from "../history";
import type { SourceReference } from "../sources";
import { markdown_blocks } from "../markdown-blocks";
import { returned_pages } from "./pdf-reading";
import { math_label, math_tokens, named_mentions } from "./math-labels";
import type { Concept } from "./math-protocol";

export interface MathLink
{
	Label:string;
	Ref:SourceReference;
	Span?:SourceReference[];
	Owner?:string;
	Concept?:Concept;
	Requires?:string[];
}

// Associate mathematical names with explicitly cited, actually returned pages.
// Never infer a dependency from proximity or the order in which tools ran.
export function pdf_citations(Text:string, Pages:ReadonlyMap<number,SourceReference>, Conflicts?:Set<string>):MathLink[]
{
	if(!Pages.size || !/pdf/i.test(Text)) { return []; }
	const Links:MathLink[]=[];
	const Add=(Name:string, Page:number, Path?:string)=>
	{
		const Ref=Pages.get(Page), Label=math_label(Name);
		if(!Label) { return; }
		if(!Ref || Path && Path!==Ref.Path && Path!==Ref.CurrentPath) { Conflicts?.add(Label);return; }
		if(!Links.some(V=>V.Label===Label && V.Ref.Page===Page)) { Links.push({Label,Ref}); }
	};
	const Lines=Text.includes("`") || Text.includes("~~~") ?
		markdown_blocks(Text).filter(B=>B.Kind!=="code").map(B=>B.Text).join("\n") : Text;
	let Heading:string|undefined;
	for(const Line of Lines.split("\n"))
	{
		if(Links.length>=32) { break; }
		if(!Line.trim()) { continue; }
		const Previous=Heading;
		Heading=undefined;
		if(/^\s*#{1,6}\s/.test(Line))
		{
			const Terms=Array.from(math_tokens(Line));
			if(Terms.length===1) { Heading=Terms[0].Label; }
		}
		if(!/pdf/i.test(Line)) { continue; }
		const Clean=Line.replace(/`+[^`]*`+/g," ").replace(/\*\*/g,"").replace(/\[\[([^\]\n]*)\]\]/g,(_,Body:string)=>
		{
			const M=/^([^#|]+\.pdf)#page=([1-9]\d{0,4})\|(.+)$/i.exec(Body);
			if(!M) { return " "; }
			const [,Path,N,Title]=M;
			const Alias=/PDF\s*第\s*([1-9]\d{0,4})\s*页/i.exec(Title);
			if(Alias && Alias[1]!==N) { return " "; }
			const Name=Title.replace(/[（(]?\s*PDF\s*第\s*[1-9]\d{0,4}\s*页\s*[）)]?/i,"").trim();
			if(!Name && Alias && Pages.get(Number(N))?.Path===Path) { return Alias[0]; }
			Add(Name,Number(N),Path);
			return " ";
		});
		const Citation=/^\s*(?:出处|来源)\s*[:：]\s*PDF\s*第\s*([1-9]\d{0,4})\s*页[。.]?\s*$/i.exec(Clean);
		if(Previous && Citation) { Add(Previous,Number(Citation[1])); }
		for(const Page of Clean.matchAll(/PDF\s*第\s*([1-9]\d{0,4})\s*页/gi))
		{
			const Before=Clean.slice(Math.max(0,Page.index!-88),Page.index).trimEnd();
			const After=Clean.slice(Page.index!+Page[0].length,Page.index!+Page[0].length+88).trimStart();
			if(/[（(]$/.test(Before) && /^[）)]/.test(After))
			{
				const Left=Before.slice(0,-1).trimEnd().replace(/[（(][\p{L} ]{1,40}[）)]$/u,"").trimEnd();
				const Last=Array.from(math_tokens(Left)).at(-1);
				if(Last && Left.endsWith(Last.Raw)) { Add(Last.Raw,Number(Page[1])); }
				else
				{
					const Name=named_mentions(Left).at(-1);
					if(Name && Left.endsWith(Name)) { Add(Name,Number(Page[1])); }
				}
			}
			else
			{
				const First=math_tokens(After.replace(/^的\s*/,"")).next().value;
				if(First?.At===0) { Add(First.Raw,Number(Page[1])); }
			}
		}
	}
	return Links;
}

// A past answer supplies a lookup hint only. No raw messages, titles or
// previous materials leave this session, and the current version must match.
export function earlier_citations(Messages:readonly ChatMessage[], Path:string, Version:string):Map<string,Set<number>>
{
	const Locations=new Map<string,Set<number>>();
	// Legacy histories predate the device index. Only visit bodies with a
	// matching versioned receipt, even when the answer is far back.
	const Users=new Map(Messages.filter(M=>M.Role==="user" && M.TurnId && M.Reading?.PdfVersion===Version).map(M=>[M.TurnId,M]));
	if(!Users.size) { return Locations; }
	for(const M of Messages)
	{
		if(M.Role!=="assistant" || !M.TurnId || M.Phase==="commentary" || M.CompletionStatus!=="completed" ||
			M.BackendResult && M.BackendResult.Status!=="completed" || M.ArchivedOnly || M.Text.length>96000) { continue; }
		const User=Users.get(M.TurnId);
		if(!User || User.Task || !User.Sources || User.CompletionStatus && User.CompletionStatus!=="completed") { continue; }
		const Pages=returned_pages(User,User.Sources);
		for(const {Label,Ref} of pdf_citations(M.Text,Pages))
		{
			if((Ref.CurrentPath??Ref.Path)!==Path || Ref.Version!==Version || !Ref.Page) { continue; }
			const Matches=Locations.get(Label)??new Set<number>();
			Matches.add(Ref.Page);
			Locations.set(Label,Matches);
		}
	}
	return Locations;
}
