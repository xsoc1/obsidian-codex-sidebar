import type { Location } from "./textbook";
import Topics from "../math/topics.json";

// The 3.8 dictionary describes common topics. For an unfamiliar description
// also look at evidence distributed over the reader's own heading, keywords
// and symbol definitions. A chapter number is not a piece of such evidence.
type Bag={Letters:Set<string>;Words:Set<string>;Parts:string[]};
export type Description=Bag & {
	Weight:number;Profiles:Map<string,number>;
	Matches:WeakMap<Bag,number>;Reasons:WeakMap<Bag,string>;
};
const Stop=new Set([..."的是什么与在理一学定上之能这有其否两等用们可和它以到吗下多对个那么了果做如何某被最要从把先再为何需要时候作让也就对于现在后如果换同其他想怎看见出只样叫此而将去给还为每"]);
const Fields=new WeakMap<object,Bag>();
export const phrase_key=(S:string)=>S.trim().replace(/\s+/gu,"").replace(/[？?。]$/,"");
export function reader_phrases(Value:string)
{
	const Items=Value.split(/\r?\n/).map(L=>L.trim()).filter(Boolean);
	if(!valid_phrases(Items)) { throw Error("每行填一个不同的问法，最多 4 行，每行 2 至 160 字。"); }
	return Items;
}
export function valid_phrases(Value:unknown):Value is string[]
{
	return Array.isArray(Value) && Value.length<=4 &&
		Value.every(V=>typeof V==="string" && V.trim()===V && V.length<=160 && phrase_key(V).length>=2 && !/[\p{Cc}\p{Cf}]/u.test(V)) &&
		new Set(Value.map(phrase_key)).size===Value.length;
}

// Restrict spelling and wording variants to the soft text signal. In
// particular, never apply these transforms to page IDs or exact notation.
const Variants=new Map([
	"極极 線线 數数 學学 維维 連连 續续 緊紧 緻致 積积 內内 開开 閉闭 範范 疇畴 變变 換换 運运 動动 應应 實实 虛虚",
	"複复 稱称 過过 邊边 際际 項项 張张 擴扩 階阶 導导 恆恒 點点 測测 體体 區区 間间 滿满 單单 組组 別别 讀读 齊齐",
	"長长 縮缩 減减 壓压 遞递 絕绝 對对 獨独 圖图 賦赋 設设 離离 斂敛 機机 條条 證证 餘余 關关 聯联 從从 個个 係系",
	"帶带 與与 鄰邻 陣阵 處处 達达 歸归 態态 構构 讓让 資资 斷断 錯错 誤误 確确 時时 隨随 轉转 權权 質质 國国 號号",
	"級级 總总 彈弹 簡简 廣广 類类 頁页 則则 負负 陽阳 兩两 規规 論论 統统 參参 將将 迴回 譜谱 穩稳 獲获 無无 佈布",
	"結结 於于 須须 為为 經经 貫贯 庫库 種种 職职 臨临 節节 選选 標标 橋桥 發发 講讲 圓圆 來来 該该 週周"
].join(" ").split(" ").map(P=>[P[0],P[1]]));

function terms(V:string)
{
	return V.normalize("NFKC").toLowerCase()
		.replace(/\p{Script=Han}/gu,C=>Variants.get(C)??C)
		.replace(/幂次|次幂/g,"幂").replace(/机率/g,"概率").replace(/期望值/g,"期望")
		.replace(/又叫|又称|也叫作/g,"称为").replace(/标量积|数量积/g,"内积")
		.replace(/线性变换/g,"线性映射").replace(/相互垂直|互相垂直|彼此垂直/g,"正交")
		.replace(/导函数/g,"导数")
		.replace(/一一对应/g,"双射").replace(/映上/g,"满射").replace(/紧致性/g,"紧性")
		.replace(/充分必要条件|必要且充分条件/g,"充要条件")
		.replace(/\\(?:mathrm|mathbf|mathbb|operatorname|text|begin|end|left|right|displaystyle)\b/g," ")
		.replace(/(?:数学|几何学|代数学|分析学)中|(?:一般|通常|往往)?(?:又名|也称为?|称为|是指)|可以说|换句话说|顾名思义/g," ")
		.replace(/([a-z])[‐‑–—-](?=[a-z])/g,"$1 ")
		.match(/\p{Script=Han}+|[a-z]{3,}/gu)??[];
}
function bag(Terms:string[]):Bag
{
	const Letters=new Set<string>(),Words=new Set<string>();
	for(const Term of Terms)
	{
		if(/^[a-z]/.test(Term))
		{
			if(!/^(?:this|that|the|and|when|then|for|with|given|how|why|which|where|any|can|are|but|what|from|let|there|have|has|does|function|theorem)$/.test(Term))
			{ Letters.add(Term.replace(/([a-z]{4})s$/,"$1")); }
			continue;
		}
		let Last="";
		for(const C of Term)
		{
			if(!Stop.has(C)) { Letters.add(C); }
			if(Last && !(Stop.has(C)&&Stop.has(Last))) { Words.add(Last+C); }
			Last=C;
		}
	}
	return {Letters,Words,Parts:Terms};
}

export function description(Query:string):Description|undefined
{
	if(Query.length<8) { return; }
	// Count the mathematical clause, not a greeting or a request for pages.
	// Keep the unmodified query for number, notation and exact title matches.
	const Content=Query.replace(/^(?:我|读者|教材|作者|书上|关于|请问)[^：:\n]{0,36}[：:]\s*/u,"")
		.replace(/[？?。]\s*(?:能否|能不能|请|帮|我|希望|麻烦).{0,48}$/u,"")
		.replace(/(?:想|请|希望|帮我)(?:找|查|定位|核对).{0,40}(?:原文|原页|陈述|章节|页码|编号|原题).*$/u,"");
	const Parts=terms(Content),Q=bag(Parts);
	if(Q.Letters.size<4 && [...Q.Letters].filter(K=>K.length>=3).length<2) { return; }
	// A short cue can unambiguously denote a known operator. In a full
	// sentence the same phrase often describes just one of the premises.
	const Size=Parts.reduce((N,T)=>N+(/^[a-z]/.test(T)?3:T.length),0);
	const Weight=Math.max(12,Math.min(220,(Size-24)*20));
	return {...Q,Weight,Profiles:Size>=12?profile_matches(Q):new Map<string,number>(),
		Matches:new WeakMap<Bag,number>(),Reasons:new WeakMap<Bag,string>()};
}
function evidence_key(L:Location)
{
	const C=L.Concept;
	return [...C?.aliases??[],...C?.terms??[],...(C?.symbols??[]).map(S=>S.meaning),
		...(/\d/.test(L.Label)?[]:[L.Label])].join(" ").replace(/[\d\s\-]+/gu," ");
}
export function evidence(L:Location,Shared?:Map<string,Bag>)
{
	const Key=L.Concept??L,Prior=Fields.get(Key);
	if(Prior) { return Prior; }
	const Text=evidence_key(L);
	const Row=Shared?.get(Text)??bag(terms(Text));
	if(Shared && Shared.size<4096) { Shared.set(Text,Row); }
	Fields.set(Key,Row);
	return Row;
}
function shared(A:Set<string>,B:Set<string>)
{
	let N=0;
	for(const K of A) { if(B.has(K)) { N++; } }
	return N;
}

// Use a length-normalized score in each channel. A single shared generic
// term in a long definition is not enough to create a new match.
function coverage(Query:Bag,Row:Bag)
{
	const Count=shared(Row.Letters,Query.Letters);
	if(Count<2) { return 0; }
	const Pairs=shared(Row.Words,Query.Words);
	if(!Pairs && Count<3 && Row.Words.size) { return 0; }
	const Letters=Count/Math.sqrt(Math.max(Row.Letters.size,4)*Query.Letters.size);
	const Words=Pairs/Math.sqrt(Math.max(Row.Words.size,4)*Math.max(Query.Words.size,1));
	return Letters+.95*Words;
}
export function alignment(Query:Description,Row:Bag)
{
	const Ready=Query.Matches.get(Row);
	if(Ready!==undefined) { return Ready; }
	const Score=coverage(Query,Row);
	Query.Matches.set(Row,Score);return Score;
}

// In a textbook the indexed name may be short while the reader remembers
// a hypothesis or a consequence. Compare that description to independently
// written operation sketches, using corpus frequency to downweight generic
// fragments. The sketches are retrieval features, not new source material.
interface Profile {Name:string;Norm:number;}
interface Posting {Weight:number; Items:Profile[];}
let Profiles:Map<string,Posting>|undefined;

function profiles()
{
	if(Profiles) { return Profiles; }
	const Index=new Map<string,Posting>();
	for(const [Name,Gloss,Text] of Topics)
	{
		const C=bag(terms(Name+" "+Text+" "+Gloss));
		const Row={Name,Norm:0};
		for(const W of [...C.Letters,...C.Words])
		{
			const List=Index.get(W)??{Weight:0,Items:[]};
			List.Items.push(Row);Index.set(W,List);
		}
	}
	for(const [Word,List] of Index)
	{
		const Idf=Math.log((Topics.length+1)/(List.Items.length+.5));
		const Noise=Word.length===2&&(Stop.has(Word[0])||Stop.has(Word[1]));
		List.Weight=Idf*(Word.length===1 ? .6 : Noise ? .3 : 1);
		for(const Row of List.Items) { Row.Norm+=List.Weight; }
	}
	Profiles=Index;return Index;
}

function profile_matches(Q:Bag)
{
	const Index=profiles(),Overlap=new Map<Profile,number>();
	let Total=0;
	for(const W of [...Q.Letters,...Q.Words])
	{
		const Keys=Index.get(W);
		if(!Keys) { continue; }
		Total+=Keys.Weight;
		for(const Row of Keys.Items) { Overlap.set(Row,(Overlap.get(Row)??0)+Keys.Weight); }
	}
	const Hits=new Map<string,number>();
	for(const [Row,Weight] of Overlap)
	{
		const Match=Weight/Math.sqrt(Row.Norm*Total);
		if(Match>=.14 && Weight>=9 && Match>(Hits.get(Row.Name)??0)) { Hits.set(Row.Name,Match); }
	}
	return new Map([...Hits].sort((A,B)=>B[1]-A[1]).slice(0,6));
}

export function shared_words(Query:Description,Row:Bag)
{
	const Ready=Query.Reasons.get(Row);
	if(Ready) { return Ready; }
	// Display contiguous overlap, never stitch together fragments from
	// separate fields. A score or a query fragment is not a source quote.
	const Matches=new Set<string>();
	for(const Part of Row.Parts)
	{
		if(Part.length<2) { continue; }
		if(Query.Parts.some(S=>S.includes(Part))) { Matches.add(Part);continue; }
		for(let I=0;I+1<Part.length;I++)
		{
			const Key=Part.slice(I,I+2);
			if(!Query.Words.has(Key) || Stop.has(Key[0])||Stop.has(Key[1])) { continue; }
			let End=I+2;
			while(End<Part.length && Query.Parts.some(S=>S.includes(Part.slice(I,End+1)))) { End++; }
			Matches.add(Part.slice(I,End));
			I=End-1;
		}
	}
	const Items=[...Matches].sort((A,B)=>B.length-A.length)
		.filter((S,I,All)=>!All.slice(0,I).some(P=>P.includes(S))).slice(0,3);
	const Label=Items.length?"词组："+Items.join("、"):"描述相近";
	Query.Reasons.set(Row,Label);return Label;
}

// Group entries with the same words. Repeated textbook headings, page
// numbers and alternate chapter numbering do not multiply scoring work.
export class RecallIndex<T extends Location>
{
	private readonly Shared=new Map<string,Bag>();
	private readonly Groups=new Map<Bag,T[]>();
	private readonly Postings=new Map<string,Bag[]>();
	add(Item:T)
	{
		const B=evidence(Item,this.Shared);
		if(B.Letters.size<2) { return; }
		const Group=this.Groups.get(B);
		if(Group) { Group.push(Item);return; }
		this.Groups.set(B,[Item]);
		for(const K of B.Letters)
		{
			const Rows=this.Postings.get(K);
			if(Rows) { Rows.push(B); } else { this.Postings.set(K,[B]); }
		}
	}
	include(Query:Description,Pool:Set<T>)
	{
		const Visited=new Set<Bag>();
		for(const Key of Query.Letters) for(const B of this.Postings.get(Key)??[])
		{
			if(Visited.has(B)) { continue; }
			Visited.add(B);
			if(alignment(Query,B)<.2) { continue; }
			for(const Item of this.Groups.get(B)!) { Pool.add(Item); }
		}
	}
}
