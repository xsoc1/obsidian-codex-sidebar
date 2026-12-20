import { math_label, math_tokens, clean_heading, printed_heading, section_first } from "../interactive/math-labels";
import { term, type Concept } from "../interactive/math-protocol";
import type { Chapter, Location } from "./textbook";
import { semantic_features } from "./meaning";
import { concept_vector, query_vector, similarity } from "./embeddings";
import { topics, topic_anchor } from "../math/topics";
import { alignment, description, evidence, phrase_key, shared_words, RecallIndex } from "./recall";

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
const scripts=(S:string)=>S.replace(/[₀-₉]+/g,V=>"_"+V).replace(/[⁰¹²³⁴-⁹]+/g,V=>"^"+V);
const letters=new Map("alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega"
	.split(" ").map((Name,I)=>[Name,"αβγδεζηθικλμνξοπρστυφχψω"[I]]));
function sym(S:string)
{
	return clean(scripts(S)).replaceAll("−","-").replace(/\\(?:lVert|rVert|Vert)|\\\||\|\||‖/g,"∥")
		.replace(/\\(?:lvert|rvert|vert)|\|/g,"∣").replace(/\\([A-Za-z]+)|[{}]/g,(Raw:string,Name?:string)=>{
		if(!Name || ["mathrm","left","right"].includes(Name)) { return ""; }
		const Char=letters.get(Name.toLowerCase());
		return Char ? (Name[0]===Name[0].toUpperCase()?Char.toUpperCase():Char) : Raw;
	});
}
const trim_query=(S:string)=>S.replace(/^(?:帮我|找一下|查一下|想找|以前|之前|上次|书里|那个|这个|关于|有关|讲的|哪里|有个)+/,"")
	.replace(/(?:(?:的|那个|这个|相关|有关)(?:结论|定理|公式|引理|定义|性质|结果|地方|那一节)|在哪里|在哪一页|在哪|是什么|是什么意思|怎么写|的含义|的意思|的记号|的证明呢|的那条|的)+$/,"");

// Rank rather than resolve: a name, notation or keyword may occur in
// several chapters. Exact numbered lookups must never drift to a near hit.
export interface ConceptHit<T extends Location=Location> { Item:T; Score:number; Match:string; Related?:string; }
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
const Meanings=new WeakMap<Location,{Label:string;Concept?:Concept;Keys:string[]}>();
export function meanings(Item:Location)
{
	const Old=Meanings.get(Item);
	if(Old && Old.Label===Item.Label && Item.Concept===Old.Concept) { return Old.Keys; }
	const Keys=semantic_features([Item.Label,...keywords(Item.Concept)]);
	Meanings.set(Item,{Label:Item.Label,Concept:Item.Concept,Keys});
	return Keys;
}

type Subject={Name:string;Weight:number;Anchor?:ReturnType<typeof topic_anchor>};
const Topics=new WeakMap<object,Subject[]>();
function anchor(L:Location,Topic:Subject)
{
	if(!Topic.Anchor)
	{
		Topic.Anchor=topic_anchor(Topic.Name,[L.Label,...L.Concept?.aliases??[]],L.Concept?.terms??[]);
	}
	return Topic.Anchor;
}
function subjects(L:Location,Repeated?:Map<string,ReturnType<typeof topics>>)
{
	const C=L.Concept,Name=!/\d/.test(L.Label) && !printed_heading(L.Label)?L.Label:"";
	if(!C && !Name) { return []; }
	const Ref=Name?L:C!;
	const Old=Topics.get(Ref);
	if(Old) { return Old; }
	const Fields=C?.aliases?.length?C.aliases:Name?[Name]:C?.terms;
	const heading=(S:string)=>{
		const Old=Repeated?.get(S);
		if(Old) { return Old; }
		const Values=topics(S,true);
		if(Repeated && Repeated.size<4096) { Repeated.set(S,Values); }
		return Values;
	};
	// The heading memo spans many books. Term support belongs to this
	// entry only, not to another copy of the same heading.
	const Result:Subject[]=Fields?.length ? heading(Fields[0]).map(T=>({...T})) : [];
	if((!Result.length || Result[0].Weight<.85) && C?.terms?.length)
	{
		for(const T of heading(C.terms.join("；")))
		{ if(!Result.some(R=>R.Name===T.Name)) { Result.push({...T}); } }
	}
	Topics.set(Ref,Result);return Result;
}

function query_plan(Query:string,Reader=false)
{
	const Input=section_first(Query.trim().slice(0,240)),Exact=math_label(Input);
	const Target=trim_query(clean(Input)),Needle=Target.toLowerCase();
	const Symbol=sym(trim_query(clean(scripts(Input))));
	const Normal=Input.normalize("NFKC");
	const Numbers=new Set([...math_tokens(Normal)].filter(T=>!T.Label.startsWith("条件 ") ||
		!/^\s*[<≤=>≥≠]/.test(Normal.slice(T.At+T.Raw.length))).map(T=>T.Label));
	const Printed=printed_heading(Input)?word(Input):"";
	const Pairs=new Set([...Needle.matchAll(/(?=([\p{Script=Han}]{2}))/gu)].map(M=>M[1]));
	const Tokens=Input.toLowerCase().match(/[a-z]{3,}/g)??[];
	const Features=Numbers.size || Printed ? [] : semantic_features([Input]);
	const Long=Pairs.size>=5 || Tokens.length>=3;
	const Vector=!Numbers.size && !Printed && Needle.length>=2 && !/^(?:[α-ωa-z][(_^]|[A-Z]\()/.test(Symbol) ? query_vector(Input) : undefined;
	const Structured=Features.length && /[∥∫Σ∑ᵀλ^'→∀∃\\]|_i|^min/u.test(Input);
	const Interests=!Numbers.size && !Printed && !Structured && (Pairs.size>=7 || Tokens.length>=3 || /[∥∫Σ∑ᵀλ^'→]/u.test(Input))?topics(Input):[];
	const Description=!Numbers.size && !Printed && (!Structured || Pairs.size>=28) && Long?description(Input):undefined;
	const Personal=Reader && !Numbers.size && !Printed && Query.length<=162?phrase_key(Query):"";
	return {Needle,Exact,Symbol,Numbers,Printed,Pairs,Tokens,Features,Long,Vector,Interests,Description,
		Personal,Structured,Threshold:Features.length ? .63 : Long ? .18 : .55};
}
type Plan=ReturnType<typeof query_plan>;

function semantic_score(Item:Location,P:Plan)
{
	if(!P.Vector) { return 0; }
	const V=concept_vector(Item);
	return V?similarity(V,P.Vector):0;
}

const Alternatives=[
	["二次误差最小化","绝对偏差最小化","最大误差最小化"],["二次正则化","一范数惩罚"],
	["逐点收敛","一致收敛"],["逐点连续","一致连续"]
];
function incompatible(Ask:string[],Keys:string[])
{
	return Alternatives.some(Group=>Group.some(K=>Ask.includes(K))&&Group.some(K=>Keys.includes(K))&&
		!Group.some(K=>Ask.includes(K)&&Keys.includes(K)));
}

const bonus=(Item:Location)=>Item.Curated||Item.Checked||Item.Via==="user"?2:0;
const hybrid=(Score:number,Similar:number)=>Math.min(98,Math.max(Score,22+Math.round(42*Similar))+Math.round(Similar*22));
const title=(Item:Location)=>Item.Concept?.aliases?.[0]??Item.Concept?.terms?.[0]??Item.Label;
const by_score=(A:ConceptHit,B:ConceptHit)=>B.Score-A.Score || A.Item.Page-B.Item.Page;
// Reserve the exact-match band even if both description channels match.
function calibrated(Score:number,Plan:Plan,Item:Location,Strength=0)
{
	const D=Plan.Description;
	if(!D || Score>=100) { return Score+bonus(Item); }
	return (Math.max(Score,Strength?36:0)+D.Weight*Strength+bonus(Item))/(1+D.Weight/50);
}

function rank<T extends Location>(Entries:Iterable<T>,Plan:Plan,Sort=true):ConceptHit<T>[]
{
	const {Needle,Exact,Symbol,Numbers,Printed,Pairs,Tokens,Features}=Plan;
	const Hits:ConceptHit<T>[]=[];
	if(!Needle && !Exact) { return Hits; }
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
		let Related:string|undefined;
		let Strength=0;
		const consider=(Key:string,Bonus:number,Display:string)=>{
			if(!Needle || Needle.length===1 && !/\p{Script=Han}/u.test(Needle)) { return; }
			let Weight=Key===Needle?100:Key.includes(Needle)?85:Key.length>=2 && Needle.includes(Key)?
				Plan.Long?Math.min(78,32+Key.length*6):78:0;
			// A field of length m contains at most m-1 distinct adjacent
			// pairs. It cannot cover half of a much longer description.
			if(!Weight && Pairs.size>=3 && 2*(Key.length-1)>=Pairs.size)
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
			if(Plan.Personal && Score<106 && Item.Phrases?.some(P=>phrase_key(P)===Plan.Personal))
			{ Score=106;Match=title(Item);Related="已记住的问法"; }
			if(Features.length && Score<100)
			{
				const Keys=meanings(Item);
				const Common=Features.filter(K=>Keys.includes(K));
				const Main=Features[0];
				if(incompatible(Features,Keys)) { continue; }
				if(Common.length && (Score<78 || Plan.Structured))
				{
					Related=Common[0];
					const Direct=Item.Concept?.aliases?.includes(Main);
					const Specific=Plan.Structured || Plan.Long && !["正交投影","最佳逼近","最小误差"].includes(Main);
					const Primary=Common.includes(Main);
					const Base=Primary?(Specific?(Direct?98:96):72):55;
					Score=Math.min(99,Base+Math.min(4,(Common.length-1)*2));
					Match=title(Item);
				}
			}
			if(Plan.Vector && Score<95)
			{
				const Similar=semantic_score(Item,Plan);
				if(Similar>=Plan.Threshold || Score>0 && Similar>.10)
				{
					if(!Score)
					{
						Related="本地语义向量";
						Match=title(Item);
					}
					Score=hybrid(Score,Similar);
				}
			}
			const Subjects=(Plan.Interests.length||Plan.Description?.Profiles.size) && Score<100?subjects(Item):[];
			if(Plan.Interests.length && Score<100) for(const Topic of Subjects)
			{
				const Request=Plan.Interests.find(T=>T.Name===Topic.Name);
				if(!Request) { continue; }
				const W=Topic.Weight*Request.Weight;
				const Boost=32+Math.round(56*W);
				if(Boost>Score)
				{
					Match=title(Item);
					Related=anchor(Item,Topic)==="none"?"词义相近":"概念线索 · "+Topic.Name;
				}
				Score=Math.min(99,Math.max(Score,Boost)+Math.round(Score*.09*W));
			}
			if(Plan.Description && Score<100)
			{
				const Row=evidence(Item),Evidence=alignment(Plan.Description,Row);
				if(Evidence>=.2)
				{
					Strength=Evidence;
					const Lexical=Plan.Description.Weight*Strength;
					if(!Score || Lexical>Score) { Related=shared_words(Plan.Description,Row);Match=title(Item); }
				}
				if(Plan.Description.Profiles.size) for(const T of Subjects)
				{
					const Affinity=Plan.Description.Profiles.get(T.Name);
					if(!Affinity) { continue; }
					const Support=Affinity*T.Weight;
					if(Support<.14) { continue; }
					const Link=anchor(Item,T);
					if(Link==="none") { continue; }
					// Prefer a distinctive account of the operation over the
					// common premise mentioned in many competing descriptions.
					const Peak=Plan.Description.Profiles.values().next().value??0;
					const Strong=Link==="heading" && Affinity===Peak && Plan.Description.Weight>80;
					const Definition=Support*(Strong?2.15:1.25);
					const Combined=Math.min(1.9,Definition+.45*Evidence);
					if(Combined>Strength)
					{
						if(!Score || Definition>Evidence) { Related="定义线索 · "+T.Name;Match=title(Item); }
						Strength=Combined;
					}
				}
			}
		}
		if(Score || Strength) { Hits.push({Item,Match,...(Related?{Related}:{}),Score:calibrated(Score,Plan,Item,Strength)}); }
	}
	return Sort?Hits.sort(by_score):Hits;
}

export function find_concepts(Entries:readonly Location[],Query:string,Reader=false):ConceptHit[]
{
	return rank(Entries,query_plan(Query,Reader));
}

function grams(Value:string,Keys:Set<string>)
{
	for(let I=1;I<Value.length;I++) { Keys.add(Value.slice(I-1,I+1)); }
}

// A posted task lets the host paint or deliver the next input event without
// imposing the browser's nested-timer delay on every batch.
function yield_to_reader()
{
	return new Promise<void>(Done=>{
		const {port1,port2}=new MessageChannel();
		port1.onmessage=()=>{port1.close();port2.close();Done();};
		port2.postMessage(null);
	});
}

// Built only for a reader-requested collection. Postings produce candidates;
// rank() applies the identical number, symbol and meaning rules as one book.
export class ConceptIndex<T extends Location>
{
	private readonly Postings=new Map<string,T[]>();
	private readonly Entries:T[]=[];
	private readonly Order=new Map<T,number>();
	private readonly Recall=new RecallIndex<T>();
	private readonly Repeated=new Map<string,ReturnType<typeof topics>>();
	private readonly Vectors=new Map<string,{Vector:Int8Array;Items:T[]}>();
	add(Item:T)
	{
		const Keys=new Set(["n:"+Item.Label,"p:"+word(Item.Label)]);
		const Label=word(Item.Label);
		grams(Label,Keys);
		if(Label.length===2) { Keys.add("a:"+Label); }
		if(printed_heading(Item.Label)) { Keys.add("p:"+Label.replace(/^§\d+(?:\.\d+)*/,"")); }
		for(const K of meanings(Item)) { Keys.add("m:"+K); }
		for(const T of subjects(Item,this.Repeated)) { Keys.add("t:"+T.Name); }
		for(const P of Item.Phrases??[]) { Keys.add("u:"+phrase_key(P)); }
		const V=concept_vector(Item);
		if(V)
		{
			const Key=String.fromCharCode(...V);
			const Row=this.Vectors.get(Key);
			if(Row) { Row.Items.push(Item); }
			else { this.Vectors.set(Key,{Vector:V,Items:[Item]}); }
		}
		if(Item.Concept) for(const F of fields(Item.Concept))
		{
			grams(F.Key,Keys);
			if(F.Key.length>1) { Keys.add("a:"+F.Key); }
			if(F.Symbol) { Keys.add("s:"+F.Symbol); }
		}
		this.Order.set(Item,this.Entries.length);
		this.Recall.add(Item);
		this.Entries.push(Item);
		for(const Key of Keys)
		{
			const List=this.Postings.get(Key);
			if(List) { List.push(Item); } else { this.Postings.set(Key,[Item]); }
		}
	}
	// Neither the same section number nor a shared letter establishes that
	// two books describe the same object. Only suggest on mathematical content.
	related(Item:Location):ConceptHit<T>[]
	{
		const Pool=new Map<T,ConceptHit<T>>();
		const Add=(Key:string,Reason:string,Score:number)=>{
			for(const Other of this.Postings.get(Key)??[])
			{
				if(Other===Item) { continue; }
				const Prior=Pool.get(Other);
				if(Prior) { Prior.Score+=5;continue; }
				Pool.set(Other,{Item:Other,Match:Reason,Score});
			}
		};
		if(Item.Concept) for(const F of fields(Item.Concept))
		{
			if(F.Key.length>1) { Add("a:"+F.Key,F.Display,90); }
		}
		for(const K of meanings(Item)) { Add("m:"+K,K,65); }
		const Vector=concept_vector(Item);
		if(Vector) for(const Row of this.Vectors.values())
		{
			const S=similarity(Vector,Row.Vector);
			if(S<.73) { continue; }
			for(const Other of Row.Items)
			{
				if(Other!==Item && !Pool.has(Other) && !incompatible(meanings(Item),meanings(Other)))
				{ Pool.set(Other,{Item:Other,Match:"本地语义向量",Score:Math.round(60*S)}); }
			}
		}
		return [...Pool.values()].sort((A,B)=>B.Score-A.Score || A.Item.Page-B.Item.Page);
	}
	search(Query:string,Reader=false)
	{
		const Batches=this.batches(Query,Reader);
		let Result=Batches.next();
		while(!Result.done) { Result=Batches.next(); }
		return Result.value;
	}
	async search_reader(Query:string,Current:()=>boolean)
	{
		const Batches=this.batches(Query,true);
		let Start=performance.now();
		while(Current())
		{
			const Result=Batches.next();
			if(Result.done) { return Result.value; }
			if(performance.now()-Start>=6)
			{
				await yield_to_reader();
				Start=performance.now();
			}
		}
	}
	// Both callers consume exactly the same ordered ranking. The live reader
	// yields between batches so typing a new query can discard the old one.
	private *batches(Query:string,Reader:boolean):Generator<void,ConceptHit<T>[]>
	{
		const Plan=query_plan(Query,Reader),Keys=new Set<string>();
		const Single=Plan.Needle.length<2 && /\p{Script=Han}/u.test(Plan.Needle);
		if(Plan.Printed) { Keys.add("p:"+Plan.Printed); }
		else if(Plan.Numbers.size) { for(const N of Plan.Numbers) { Keys.add("n:"+N); } }
		else if(!Single)
		{
			grams(Plan.Needle,Keys);
			// A longer match must share a second bigram. Drop the most
			// common one (e.g. 定理) but keep complete two-character names.
			if(Plan.Pairs.size>1)
			{
				let Frequent="",Count=0;
				for(const K of Plan.Pairs)
				{
					const N=this.Postings.get(K)?.length??0;
					if(N>Count && Plan.Needle.indexOf(K)===Plan.Needle.lastIndexOf(K)) { Frequent=K;Count=N; }
				}
				if(Frequent) { Keys.delete(Frequent);Keys.add("a:"+Frequent); }
			}
			Keys.add("s:"+Plan.Symbol);
			if(Plan.Personal) { Keys.add("u:"+Plan.Personal); }
			for(const K of Plan.Features) { Keys.add("m:"+K); }
			for(const T of Plan.Interests) { Keys.add("t:"+T.Name); }
			if(Plan.Description) for(const Name of Plan.Description.Profiles.keys()) { Keys.add("t:"+Name); }
		}
		const Pool=new Set<T>(Single?this.Entries:[]);
		for(const K of Keys)
		{
			for(const I of this.Postings.get(K)??[]) { Pool.add(I); }
			yield;
		}
		if(Plan.Description) { this.Recall.include(Plan.Description,Pool); }
		const Ranked:ConceptHit<T>[]=[],Batch:T[]=[];
		for(const Item of Pool)
		{
			Batch.push(Item);
			if(Batch.length===128)
			{
				Ranked.push(...rank(Batch,Plan,false));Batch.length=0;
				yield;
			}
		}
		if(Batch.length) { Ranked.push(...rank(Batch,Plan,false)); }
		// A dense-only bucket did not match any lexical, structural or
		// topic posting. Score it once, not once per occurrence in a book.
		let Compared=0;
		if(Plan.Vector) for(const Row of this.Vectors.values())
		{
			if(++Compared%256===0) { yield; }
			const S=similarity(Row.Vector,Plan.Vector);
			if(S<Plan.Threshold) { continue; }
			const Weight=hybrid(0,S);
			for(const Item of Row.Items)
			{
				if(Pool.has(Item) || Plan.Features.length&&incompatible(Plan.Features,meanings(Item))) { continue; }
				Ranked.push({Item,Score:calibrated(Weight,Plan,Item),Match:title(Item),Related:"本地语义向量"});
				if(Ranked.length%256===0) { yield; }
			}
		}
		return Ranked.sort((A,B)=>by_score(A,B)||this.Order.get(A.Item)!-this.Order.get(B.Item)!);
	}
}
