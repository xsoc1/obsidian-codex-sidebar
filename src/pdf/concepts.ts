import { math_label, math_tokens, clean_heading, printed_heading } from "../interactive/math-labels";
import { term, type Concept } from "../interactive/math-protocol";
import type { Chapter, Location } from "./textbook";

// Only take short headings and explicit parenthetical names. Neither
// paragraph bodies nor generated definitions belong in a navigation index.
export function title_concept(Line:string,Label:string):Concept|undefined
{
	const Head=clean_heading(Line).replace(/\*\*/g,"");
	const Token=math_tokens(Head).next().value;
	if(!Token || Token.At!==0 || Token.Label!==Label) { return; }
	const Tail=Head.slice(Token.Raw.length).trim();
	const Name=/^[（(]([^（()）]{2,40})[)）]/.exec(Tail)?.[1] ??
		/^(?:[-:：·—.]\s*)?([\p{L}\p{M}·\- ]{2,40})$/u.exec(Tail)?.[1];
	if(!Name || /PDF|第\s*\d|^证明|[。！？；]|\d+\s*页/i.test(Name)) { return; }
	try { return {aliases:[term(Name)]}; }
	catch { return; }
}

export function join_concept(A:Concept|undefined,B:Concept):Concept
{
	const Joined:Concept={};
	for(const K of ["aliases","terms"] as const)
	{
		const Values=[...new Set([...(A?.[K]??[]),...(B[K]??[])])].slice(0,6);
		if(Values.length) { Joined[K]=Values; }
	}
	const Symbols=[...(A?.symbols??[])];
	for(const V of B.symbols??[])
	{
		if(Symbols.length<6 && !Symbols.some(S=>S.symbol===V.symbol && S.meaning===V.meaning)) { Symbols.push({...V}); }
	}
	if(Symbols.length) { Joined.symbols=Symbols; }
	return Joined;
}

export function keywords(C?:Concept):string[]
{
	return [...new Set([...(C?.aliases??[]),...(C?.terms??[]),...(C?.symbols??[]).map(S=>S.symbol+"："+S.meaning)])];
}

const clean=(S:string)=>S.normalize("NFKC").replace(/[\s$·、,，。！？?]/g,"");
const word=(S:string)=>clean(S).toLowerCase();
const letters=new Map("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega"
	.split(" ").map((Name,I)=>[Name,"αβγδεζηθικλμνξοπρστυφχψω"[I]]));
function sym(S:string)
{
	return clean(S).replace(/\\([A-Za-z]+)|[{}]/g,(Raw:string,Name?:string)=>{
		if(!Name || ["mathrm","left","right"].includes(Name)) { return ""; }
		const Char=letters.get(Name.toLowerCase());
		return Char ? (Name[0]===Name[0].toUpperCase()?Char.toUpperCase():Char) : Raw;
	});
}
const trim_query=(S:string)=>S.replace(/^(?:帮我|找一下|查一下|想找|以前|之前|上次|书里|那个|这个|关于|有关|讲的|哪里|有个)+/,"")
	.replace(/(?:(?:的|那个|这个|相关|有关)(?:结论|定理|公式|引理|定义|性质|结果|地方|那一节)|在哪里|在哪一页|在哪|是什么|是什么意思|怎么写|的含义|的意思|的记号|的证明呢|的那条|的)+$/,"");

// Rank rather than resolve: a name, notation or keyword may occur in
// several chapters. Exact numbered lookups must never drift to a near hit.
export interface ConceptHit { Item:Location; Score:number; Match:string; }
interface SearchField { Key:string; Display:string; Bonus:number; Symbol?:string; }
// Book updates replace concept values; no need to normalize every symbol
// again for each keystroke of a search in the same snapshot.
const Memo=new WeakMap<Concept,SearchField[]>();
function fields(C:Concept)
{
	const Prior=Memo.get(C);
	if(Prior) { return Prior; }
	const Result:SearchField[]=[];
	for(const V of C.aliases??[]) { Result.push({Key:word(V),Display:V,Bonus:4}); }
	for(const V of C.terms??[]) { Result.push({Key:word(V),Display:V,Bonus:1}); }
	for(const S of C.symbols??[])
	{
		Result.push({Key:word(S.meaning),Display:S.symbol+"："+S.meaning,Bonus:2,Symbol:sym(S.symbol)});
	}
	Memo.set(C,Result);return Result;
}

// Display a nearby chapter as context for repeated names, never as proof
// of membership. A directory may be partial, or use its own numbering.
export function chapter_hint(Chapters:readonly Chapter[],Page:number)
{
	for(let I=Chapters.length-1;I>=0;I--)
	{
		const C=Chapters[I];
		if(C.Page<=Page && /^(?:第\s*[\d一二三四五六七八九十百零〇]+\s*[章编卷]|chapter\s+\w+|part\s+\w+)/i.test(C.Title)) { return C.Title; }
	}
}
export function find_concepts(Entries:readonly Location[],Query:string):ConceptHit[]
{
	const Input=Query.trim().slice(0,100),Exact=math_label(Input);
	const Target=trim_query(clean(Input)),Needle=Target.toLowerCase();
	const Symbol=sym(Target);
	const Numbers=new Set([...math_tokens(Input.normalize("NFKC"))].map(T=>T.Label));
	const Printed=printed_heading(Input)?word(Input):"";
	const Hits:ConceptHit[]=[];
	if(!Needle && !Exact) { return Hits; }
	const Pairs=new Set([...Needle.matchAll(/(?=([\p{Script=Han}]{2}))/gu)].map(M=>M[1]));
	const Tokens=Input.toLowerCase().match(/[a-z]{3,}/g)??[];
	for(const Item of Entries)
	{
		if(Printed)
		{
			const Key=word(Item.Label);
			if(Key===Printed || !Printed.startsWith("§") && Key.replace(/^§\d+(?:\.\d+)*/,"")===Printed)
			{ Hits.push({Item,Match:Item.Label,Score:120}); }
			continue;
		}
		if(Numbers.size && !Numbers.has(Item.Label)) { continue; }
		let Score=Item.Label===Exact || Numbers.has(Item.Label)?120:0,Match=Item.Label;
		const consider=(Key:string,Bonus:number,Display:string)=>{
			if(!Needle || Needle.length===1 && !/\p{Script=Han}/u.test(Needle)) { return; }
			let Weight=Key===Needle?100:Key.includes(Needle)?85:Key.length>=2 && Needle.includes(Key)?78:0;
			if(!Weight && Pairs.size>=3)
			{
				let Common=0;
				for(const Q of Pairs) { if(Key.includes(Q)) { Common++; } }
				if(Common>=2 && Common/Pairs.size>=.5) { Weight=Math.round(65*Common/Pairs.size); }
			}
			if(!Weight && Tokens.length>1 && Tokens.every(W=>Key.includes(W))) { Weight=65; }
			if(Weight && Weight+Bonus>Score) { Score=Weight+Bonus;Match=Display; }
		};
		if(!Numbers.size)
		{
			consider(word(Item.Label),5,Item.Label);
			if(Item.Concept) for(const F of fields(Item.Concept))
			{
				if(Symbol && Symbol===F.Symbol && Score<110) { Score=110;Match=F.Display; }
				consider(F.Key,F.Bonus,F.Display);
			}
		}
		if(Score) { Hits.push({Item,Match,Score:Score+(Item.Curated||Item.Checked||Item.Via==="user"?2:0)}); }
	}
	return Hits.sort((A,B)=>B.Score-A.Score || A.Item.Page-B.Item.Page);
}
