import type { ChatMessage } from "../history";
import type { SourceReference } from "../sources";
import { answer_labels, declarations, joint_proof, math_chain, math_label, math_tokens } from "./math-labels";
import { interactive_markdown, interactive_output, type InteractiveOutput } from "./protocol";
import { pdf_citations, type MathLink } from "./math-references";
import { returned_pages } from "./pdf-reading";
import { locate_symbol } from "./symbols";
import { valid_log } from "../reading-log";
import { dependencies, prose_paths, type Dependency } from "./dependencies";
import { answer_network } from "./network-view";

function markdown_links(User:ChatMessage, Refs:readonly SourceReference[], Wanted:Set<string>):MathLink[]
{
	const Links:MathLink[]=[];
	const C=User.Context;
	if(C && !C.Pdf && !C.PdfTarget && C.Version && (C.Mapping==="源块" || C.Mapping==="源文本"))
	{
		const Sources=Refs.filter(R=>R.Kind==="markdown" && R.PathExact && R.Purpose!=="explanation" && R.VersionKind==="file-text");
		for(const D of declarations(C.Text,Wanted))
		{
			const Match=locate_symbol({id:"entry",symbol:D.Label,meaning:"数学条目",quote:D.Quote},[C],Sources);
			if(Match.Status==="matched" && Match.Source?.Anchor===D.Quote && Match.Source.LineStart!=null)
			{
				Links.push({Label:D.Label,Ref:Match.Source});
			}
		}
	}
	if(!valid_log(User.Reading) || User.Reading.Mode!=="local") { return Links; }
	if(User.Reading.Via==="api")
	{
		for(const Entry of User.Reading.Entries)
		{
			if(Entry.Kind!=="note" || Entry.Outcome!=="returned" || !Array.isArray(Entry.Marks)) { continue; }
			const R=Refs.find(V=>V.Id===Entry.Ref && V.Kind==="markdown" && V.Purpose==="read" && V.Path===C?.Path &&
				V.Host==="client-snapshot" && V.PathExact && V.VersionKind==="file-text" && V.Version);
			if(!R || R.LineStart==null || R.LineEnd==null || !User.Sources?.some(S=>S.Id===R.Id && S.Version===R.Version && S.Path===R.Path)) { continue; }
			for(const Mark of Entry.Marks.slice(0,32))
			{
				if(!Mark || !Wanted.has(Mark.Label) || !Number.isSafeInteger(Mark.Line) || Mark.Line<R.LineStart || Mark.Line>R.LineEnd) { continue; }
				const Next=Entry.Marks.find(N=>N?.Line>Mark.Line && Number.isSafeInteger(N.Line));
				Links.push({Label:Mark.Label,Ref:{...R,LineStart:Mark.Line,LineEnd:Math.min(R.LineEnd,(Next?.Line??Mark.Line+8)-1)}});
			}
		}
		return Links;
	}
	const Read=new Set(User.Reading.Entries.filter(E=>E.Kind==="note" && E.Outcome==="returned").map(E=>E.Ref));
	for(const Ref of Refs)
	{
		const Range=Ref.Range;
		if(Ref.Kind!=="tool-read" || Ref.Host!=="desktop-read" || !Ref.PathExact || !Ref.Version || !Range || !Ref.Anchor ||
			Ref.VersionKind!=="cli-output" || !Ref.Id.startsWith("read-quote-") || Range.To-Range.From!==Ref.Anchor.length) { continue; }
		// An inherited quote or an unrelated hit cannot confer authority here.
		if(!User.Sources?.some(R=>Read.has(R.Id) && R.Kind==="tool-read" && R.Version===Ref.Version && R.Host===Ref.Host &&
			R.Path===Ref.Path && (R.CurrentPath??R.Path)===(Ref.CurrentPath??Ref.Path) && R.Range && R.Range.Total===Range.Total &&
			R.Range.From<=Range.From && R.Range.To>=Range.To)) { continue; }
		const D=declarations(Ref.Anchor,Wanted)[0];
		if(D?.From===0) { Links.push({Label:D.Label,Ref}); }
	}
	return Links;
}

// Keep explicit chains intact. Prose may also supply independently grounded
// branches, without requiring the model to write a special footer.
export function math_navigation(Text:string, User:ChatMessage, Refs:readonly SourceReference[], Output?:InteractiveOutput)
{
	const Links=new Map<string,MathLink>(), Ambiguous=new Set<string>();
	const Chains:MathLink[][]=[];
	const Edges:Dependency[]=[];
	if(!Refs.length || User.Task || Text.length>96000) { return {Links,Chains,Edges}; }
	const Control=Output??interactive_output(Text,true);
	Text=interactive_markdown(Text,Control);
	const Relations=Control.Status==="ready"?Control.Spec?.relations??[]:[];
	const Wanted=answer_labels(Text);
	if(!Wanted.size) { return {Links,Chains,Edges}; }
	const Pages=returned_pages(User,Refs);
	const Candidates=[...pdf_citations(Text,Pages),...markdown_links(User,Refs,Wanted)];
	for(const R of Relations)
	{
		for(const N of R.nodes)
		{
			const Label=math_label(N.symbol);
			if(!Label || !Wanted.has(Label) || /\.pdf#|\[\[|https?:/i.test(N.meaning)) { continue; }
			const Numbers=[...N.meaning.matchAll(/PDF\s*第\s*(\d+)\s*页/gi)];
			const Ref=Numbers.length===1 && Pages.get(Number(Numbers[0][1]));
			if(Ref) { Candidates.push({Label,Ref}); }
		}
	}
	for(const Item of Candidates)
	{
		const {Label,Ref}=Item, Old=Links.get(Label)?.Ref;
		if(Ambiguous.has(Label)) { continue; }
		const SameLine=Old?.Kind==="markdown" && Ref.Kind==="markdown" && Old.LineStart!=null && Old.LineStart===Ref.LineStart;
		if(Old && (Old.Path!==Ref.Path || Old.Version!==Ref.Version || Old.Page!==Ref.Page ||
			!SameLine && (Old.Range?.From!==Ref.Range?.From || Old.LineStart!==Ref.LineStart)))
		{
			Links.delete(Label); Ambiguous.add(Label); continue;
		}
		Links.set(Label,Item);
	}
	if(Links.size>=2)
	{
		let Fence="";
		for(const Line of Text.split("\n"))
		{
			const Marker=/^\s*(`{3,}|~{3,})/.exec(Line)?.[1];
			if(Marker) { Fence=!Fence?Marker:Marker.startsWith(Fence)?"":Fence; continue; }
			if(Fence) { continue; }
			const Labels=math_chain(Line);
			if(!Labels || !Labels.every(Name=>Links.has(Name))) { continue; }
			const Chain=Labels.map(Name=>Links.get(Name)!);
			const First=Chain[0].Ref;
			if(First.Kind==="pdf")
			{
				const OnLine=pdf_citations(Line,Pages);
				for(const Token of math_tokens(Line))
				{
					const Pair=joint_proof(Line.slice(Token.At));
					if(!Pair) { continue; }
					const A=Links.get(Pair.Label), B=Links.get(Pair.Proof);
					if(A?.Ref.Page && B?.Ref.Page && A.Ref.Page!==B.Ref.Page &&
						Pair.Pages.includes(A.Ref.Page) && Pair.Pages.includes(B.Ref.Page)) { OnLine.push(A,B); }
				}
				if(!Chain.every(I=>OnLine.some(C=>C.Label===I.Label && C.Ref===I.Ref))) { continue; }
			}
			if(Chain.every(I=>(I.Ref.Kind==="pdf")===(First.Kind==="pdf"))) { Chains.push(Chain); }
			if(Chains.length===4) { break; }
		}
	}
	Edges.push(...dependencies(Text,Links,Chains,Relations));
	for(const Path of prose_paths(Links,Edges))
	{
		if(!Chains.some(C=>C.some(I=>Path.includes(I)))) { Chains.push(Path); }
	}
	return {Links,Chains,Edges};
}

type Open=(Route:readonly MathLink[], Index:number, Trigger:HTMLElement)=>void;
export function bind_math_navigation(Root:HTMLElement, Answer:string, User:ChatMessage, Refs:readonly SourceReference[], Open:Open,
	VerifiedLinks:Map<HTMLAnchorElement,()=>void>, Navigation?:ReturnType<typeof math_navigation>):void
{
	const {Links,Chains,Edges}=Navigation??math_navigation(Answer,User,Refs);
	if(!Links.size) { return; }
	if(Edges.length && Root.parentElement)
	{
		answer_network(Root.parentElement,{Links,Edges},(Link,Trigger)=>Open([Link],0,Trigger));
	}
	// Keep existing wiki markup and modified-click behavior. Only an exact
	// path + matching page + label can opt into the versioned trail viewer.
	if(Answer.includes("[["))
	{
		const Pages=returned_pages(User,Refs);
		for(const A of Root.querySelectorAll<HTMLAnchorElement>("a.internal-link[data-href]"))
		{
			const Dest=A.dataset.href, Caption=A.textContent;
			if(!Dest || !Caption || !/\.pdf#page=\d+$/i.test(Dest)) { continue; }
			const [Citation]=pdf_citations("[["+Dest+"|"+Caption+"]]",Pages);
			let Item=Citation && Links.get(Citation.Label);
			if(!Citation && /^PDF\s*第\s*\d+\s*页$/i.test(Caption))
			{
				const Ref=Pages.get(Number(Caption.match(/\d+/)?.[0]));
				if(!Ref || Dest!==Ref.Path+"#page="+Ref.Page) { continue; }
				const Candidates=[...Links.values()].filter(I=>I.Ref===Ref);
				if(Candidates.length===1) { Item=Candidates[0]; }
			}
			if(!Item || Citation && Item.Ref.Id!==Citation.Ref.Id) { continue; }
			const Routes=Chains.filter(C=>C.includes(Item));
			const Route=Routes.length===1 ? Routes[0] : [Item];
			VerifiedLinks.set(A,()=>Open(Route,Route.indexOf(Item),A));
		}
	}
	const Doc=Root.ownerDocument, Walker=Doc.createTreeWalker(Root,4);
	const Nodes:Text[]=[];
	while(Walker.nextNode())
	{
		const T=Walker.currentNode as Text;
		if(!T.parentElement?.closest("a,button,code,pre,svg,math,mjx-container,.math,.internal-embed,[role=button],[contenteditable],[hidden]")) { Nodes.push(T); }
	}
	const Linked=new Set<string>();
	for(const T of Nodes)
	{
		const Parts:Node[]=[];
		for(const Line of T.data.split(/(?<=\n)/))
		{
			const Direct=math_chain(Line.trim());
			const Explicit=Direct && Chains.find(C=>C.length===Direct.length && C.every((I,K)=>I.Label===Direct[K]));
			const Items=Array.from(math_tokens(Line));
			for(const I of Links.values())
			{
				if(/\d/.test(I.Label)) { continue; }
				const At=Line.indexOf(I.Label);
				if(At>=0) { Items.push({At,Raw:I.Label,Label:I.Label}); }
			}
			const Stops:{At:number;End:number;Button:HTMLElement}[]=[];
			let Paired=0;
			for(const {Label,Raw,At} of Items.sort((A,B)=>A.At-B.At))
			{
				const I=Links.get(Label);
				if(!I || At<(Stops.at(-1)?.End??0) || !Explicit && Linked.has(Label)) { continue; }
				const Joint=Explicit ? joint_proof(Line.slice(At)) : undefined;
				const Suffix=/^[ \t]*[（(]\s*PDF\s*第\s*(\d+)\s*页\s*[）)]/i.exec(Line.slice(At+Raw.length));
				if(Suffix && Number(Suffix[1])!==I.Ref.Page) { continue; }
				const PageText=Joint?.Suffix??Suffix?.[0];
				const End=At+(Joint?.Length??(Raw.length+(PageText?.length??0)));
				const Routes=Chains.filter(C=>C.includes(I));
				const Route=Explicit || (Routes.length===1 ? Routes[0] : [I]);
				const Index=Route.indexOf(I);
				if(Index<0) { continue; }
				const Button=Doc.createElement("span");
				Button.className="codex-math-anchor";
				Button.tabIndex=0;
				Button.setAttribute("role","button");
				Button.setAttribute("aria-haspopup","dialog");
				if(Route.length>1) { Button.setAttribute("aria-description","依据链第 "+(Index+1)+" 项，共 "+Route.length+" 项"); }
				Button.textContent=Raw;
				if(Joint)
				{
					Paired++;
					Button.classList.add("has-proof");
					Button.appendChild(Doc.createElement("span")).textContent=Joint.Join;
				}
				if(PageText)
				{
					const Page=Button.appendChild(Doc.createElement("span"));
					Page.className="codex-math-page";
					const PageNumber=PageText.match(/第[\s\d、,，]+页/)!;
					if(Explicit)
					{
						const Prefix=Page.appendChild(Doc.createElement("span"));
						Prefix.className="codex-sr-only";
						Prefix.textContent=PageText.slice(0,PageNumber.index);
						Page.append(PageNumber[0]);
						const Tail=Page.appendChild(Doc.createElement("span"));
						Tail.className="codex-sr-only";
						Tail.textContent=PageText.slice(PageNumber.index!+PageNumber[0].length);
					}
					else { Page.textContent=PageText; }
				}
				Button.addEventListener("click",()=>{
					const S=Doc.getSelection();
					if(!S || S.isCollapsed || !S.containsNode(Button,true)) { Open(Route,Index,Button); }
				});
				Button.addEventListener("keydown",E=>{
					if(!E.isComposing && (E.key==="Enter" || E.key===" ")) { E.preventDefault();E.stopPropagation();Open(Route,Index,Button); }
				});
				Stops.push({At,End,Button});Linked.add(Label);
			}
			const Path=Explicit && Stops.length+Paired===Explicit.length ? Doc.createElement("span") : undefined;
			if(Path)
			{
				Path.className="codex-math-path";
				Path.setAttribute("role","group");
				if(Stops.length>3) { Path.classList.add("is-long"); }
				Parts.push(Path);
			}
			let Start=0;
			for(const {At,End,Button} of Stops)
			{
				const Gap=Line.slice(Start,At);
				if(Path)
				{
					const Step=Path.appendChild(Doc.createElement("span"));
					Step.textContent=Gap;
					if(!Start)
					{
						Step.className="codex-sr-only";
						Step.id="math-path-"+crypto.randomUUID();
						Path.setAttribute("aria-labelledby",Step.id);
					}
					else { Step.className="codex-math-direction"; }
					Path.appendChild(Button);
				}
				else { Parts.push(Doc.createTextNode(Gap),Button); }
				Start=End;
			}
			Parts.push(Doc.createTextNode(Line.slice(Start)));
		}
		if(Parts.some(P=>P.nodeType===1)) { T.replaceWith(...Parts); }
	}
}
