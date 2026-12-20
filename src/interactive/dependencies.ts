import type { MathLink } from "./math-references";
import { math_label, math_tokens } from "./math-labels";
import type { RelationSpec } from "./structures";
import type { SymbolSpec } from "./symbols";
import type { RelationKind } from "./math-protocol";

export interface Dependency { From:string; To:string; Evidence?:string; Kind?:RelationKind; }
export interface DependencyGraph { Links:Map<string,MathLink>; Edges:Dependency[]; }

export function relation_source(Node:SymbolSpec,Links?:ReadonlyMap<string,MathLink>):MathLink|undefined
{
	if(!Links || /\.pdf#|\[\[|https?:/i.test(Node.meaning)) { return; }
	const Item=Links.get(math_label(Node.symbol)??"");
	if(!Item) { return; }
	const Pages=Array.from(Node.meaning.matchAll(/PDF\s*第\s*(\d+)\s*页/gi),M=>Number(M[1]));
	return Pages.every(P=>P===Item.Ref.Page) ? Item : undefined;
}

// Match an entire affirmative clause. Co-occurrence, page order, hypotheses
// about a possible proof, and a failed attempt never imply a directed edge.
const List=String.raw`@(?:(?:[、和与及,，]|以及)@)*`;
const Forward=new RegExp("^(?:再|又|并|进而|然后)?(?:由|从|根据|利用|依据|应用|用|结合)("+List+")(?:可|即|即可|可以|能|直接|就|便){0,2}(?:推出|推得|得到|得出|导出|证明|可知|可得|得)("+List+")$");
const Reverse=new RegExp("^("+List+")(?:中|的推导|的证明)?(?:直接|还|需|要|主要|同时|分别)?(?:需要|依赖于|依赖|用到|用了|使用|引用|基于|依据|来自|应用|利用|由)(?:了)?("+List+")(?:得到|推出|得出)?$");
const Direct=new RegExp("^("+List+")(?:共同|一起|联合)?(?:推出|给出|可推出|用于证明|可得|用于)("+List+")$");
const Corollary=new RegExp("^(@)(?:是|为)("+List+")的(?:直接)?(?:推论|结果)$");

// Work only with aliases whose page and exact path already agree. A link
// in another document must not lend authority to a homonymous theorem.
function readable(Line:string,Links:ReadonlyMap<string,MathLink>)
{
	return Line.replace(/\*\*/g,"").replace(/\[\[([^#|\]]+\.pdf)#page=(\d+)\|([^\]]+)\]\]/gi,(_,Path,N,Caption)=>{
		const Label=math_label(Caption.replace(/[（(]?\s*PDF\s*第\s*\d+\s*页\s*[）)]?/i,"").trim());
		const Ref=Label && Links.get(Label)?.Ref;
		const Alias=/PDF\s*第\s*(\d+)\s*页/i.exec(Caption);
		if(!Label && Alias && Alias[0]===Caption.trim() && Alias[1]===N &&
			[...Links.values()].some(L=>L.Ref.Path===Path && L.Ref.Page===Number(N))) { return Caption; }
		if(!Ref || Ref.Page!==Number(N) || (Ref.Path!==Path && Ref.CurrentPath!==Path) || (Alias && Alias[1]!==N)) { return "?"; }
		return Label+"（PDF 第 "+N+" 页）";
	});
}

function assertion(Clause:string,Links:ReadonlyMap<string,MathLink>):[string[],string[]]|undefined
{
	if(!Clause || Clause.length>420 || /[?？@否未]|不能|不依赖|无需|无须|并非|反例|假如|可能|倘若|如果|设想|并不|未必|不一定|比如|例如/.test(Clause)) { return; }
	const Line=Clause.replace(/\*\*/g,"").replace(/^\s*[-+]\s+/,"");
	const Names:string[]=[];
	let Prepared="",Last=0;
	const Tokens=Array.from(math_tokens(Line));
	for(const Label of Links.keys())
	{
		if(/\d/.test(Label)) { continue; }
		const At=Line.indexOf(Label);
		if(At>=0) { Tokens.push({Label,Raw:Label,At}); }
	}
	for(const M of Tokens.sort((A,B)=>A.At-B.At || B.Raw.length-A.Raw.length))
	{
		if(M.At<Last) { continue; }
		// “定理 X 的证明用到…” may only have a citation to theorem X. A
		// separately cited proof still keeps its own, more precise anchor.
		const Item=Links.get(M.Label) ?? (M.Label.endsWith("的证明") && /^(?:用到|使用|用了|依赖)/.test(Line.slice(M.At+M.Raw.length).trimStart()) ?
			Links.get(M.Label.slice(0,-3)) : undefined);
		if(!Item || Names.length===10) { return; }
		const Page=/^\s*[（(]\s*PDF\s*第\s*(\d+)\s*页\s*[）)]/i.exec(Line.slice(M.At+M.Raw.length));
		if(Page && Number(Page[1])!==Item.Ref.Page) { return; }
		Prepared+=Line.slice(Last,M.At)+"@";
		Names.push(Item.Label);
		Last=M.At+M.Raw.length+(Page?.[0].length??0);
	}
	if(Names.length<2 || new Set(Names).size!==Names.length) { return; }
	Prepared=(Prepared+Line.slice(Last)).replace(/\s+/g,"").replace(/^在?证明@时[,，]?(?=用到|用了|使用|引用)/,"@");
	const ForwardMatch=Forward.exec(Prepared)??Direct.exec(Prepared),Match=ForwardMatch??Reverse.exec(Prepared)??Corollary.exec(Prepared);
	if(!Match) { return; }
	const At=Match[1].split("@").length-1;
	// Don't turn two parallel lists into a complete bipartite graph.
	if(At>1 && Names.length-At>1) { return; }
	return ForwardMatch ? [Names.slice(0,At),Names.slice(At)] : [Names.slice(At),Names.slice(0,At)];
}

export function dependencies(Text:string, Links:ReadonlyMap<string,MathLink>, Chains:readonly MathLink[][],
	Relations:readonly RelationSpec[]=[]):Dependency[]
{
	const Edges=new Map<string,Dependency>();
	const Add=(From:string,To:string,Evidence?:string)=>{
		if(From===To || Edges.size>=40) { return; }
		const Id=JSON.stringify([From,To]);
		if(!Edges.has(Id) || Evidence) { Edges.set(Id,{From,To,...(Evidence?{Evidence}:{})}); }
	};
	for(const Chain of Chains)
	{
		// A theorem paired with its proof in one citation is not a new claim
		// about logical order between theorem and proof.
		for(let I=1;I<Chain.length;I++)
		{
			const A=Chain[I-1].Label,B=Chain[I].Label;
			if(B===A+"的证明") { continue; }
			Add(A,B);
		}
	}
	if(Links.size<2) { return [...Edges.values()]; }
	// Existing codex-ui maps can express a fork more clearly than prose.
	// Require a statement about dependencies and grounded endpoints. In
	// particular an arbitrary map of spaces and operators is not a proof DAG.
	for(const R of Relations)
	{
		if(!/依赖|依据|前提|推导/.test(R.title) || /逆向|反向|非依赖|不依赖|[?？]/.test(R.title)) { continue; }
		const Nodes=new Map<string,string>();
		for(const N of R.nodes)
		{
			const Item=relation_source(N,Links);
			if(!Item) { continue; }
			Nodes.set(N.id,Item.Label);
		}
		for(const E of R.edges)
		{
			const From=Nodes.get(E.from),To=Nodes.get(E.to);
			if(!From || !To || /[?？]|不依赖|无需|反例|不能|未用|依赖于|用到|可能|假如/.test(E.label)) { continue; }
			Add(From,To,From+" → "+To+"："+E.label);
		}
	}
	let Fence="";
	for(const Raw of Text.split("\n"))
	{
		const Marker=/^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(Raw)?.[1];
		if(Marker) { Fence=!Fence?Marker:Marker.startsWith(Fence)?"":Fence;continue; }
		if(Fence || Raw.length>3200 || /[`]|^\s*(?:>|#{1,6} |依据[：:])/.test(Raw)) { continue; }
		for(const Sentence of readable(Raw,Links).split(/[。；;]/))
		{
			if(/[?？]|不能|不是|不应|并非|假如|如果|能否|是否|反例|未必|例如|比如/.test(Sentence)) { continue; }
			for(const Clause of Sentence.replace(/[,，]\s*(?=(?:可|即可|得到|推出|得出))/, "").split(/[,，](?=\s*(?:再|又|并|进而|由|根据|利用|应用|从))/))
			{
				const Match=assertion(Clause,Links);
				if(!Match) { continue; }
				for(const A of Match[0]) { for(const B of Match[1]) { Add(A,B,Clause.trim()); } }
			}
		}
	}
	return [...Edges.values()];
}

export function neighbours(Edges:readonly Dependency[],Id:string)
{
	return {Bases:Edges.filter(E=>E.To===Id), Uses:Edges.filter(E=>E.From===Id)};
}

// Make the existing previous/next preview available for prose too. A fork
// stays a graph; choosing a path there is the reader's decision.
export function prose_paths(Links:ReadonlyMap<string,MathLink>,Edges:readonly Dependency[]):MathLink[][]
{
	const Paths:MathLink[][]=[];
	for(const I of Links.values())
	{
		if(neighbours(Edges,I.Label).Bases.length) { continue; }
		const Path=[I];
		while(Path.length<8)
		{
			const {Uses}=neighbours(Edges,Path[Path.length-1].Label);
			if(Uses.length!==1 || !Uses[0].Evidence || neighbours(Edges,Uses[0].To).Bases.length!==1) { break; }
			const Next=Links.get(Uses[0].To);
			if(!Next || Path.includes(Next) || (Next.Ref.Kind==="pdf")!==(I.Ref.Kind==="pdf")) { break; }
			Path.push(Next);
		}
		if(Path.length>1 && !neighbours(Edges,Path[Path.length-1].Label).Uses.length) { Paths.push(Path); }
	}
	return Paths;
}
