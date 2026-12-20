import Topics from "./topics.json";
import { compact } from "./notation";

// Descriptions of standard constructions, for retrieval only. They provide
// terminology and formula patterns, not claims about a reader's particular book.
type Profile={Name:string;Terms:string[]};
interface Feature { Frequency:number; Ids:number[]; }
interface Glossary { All:Profile[]; Postings:Map<string,Feature>; }
let Loaded:Glossary|undefined;
const stop=new Set([..."什么多少一个这怎样如何可哪为定理公法条件有在或到是而的上两时和对了让不与出用从只去那之把成其再后先所等它就学也给求都第看能否要中以每"]);
const Generic=/^(?:定理|定义|函数|极限|连续|有限|区间|矩阵|空间|点|子空间|序列|数列|平均|算子|估计|线性|映射|积分|测度|概率|半径|变换|开集|向量|线性变换|多项式|收敛|导数|平方|两个函数|范数|个数|条件|次序)$/;
function surface(V:string)
{
	return compact(V).replace(/\\(?:operatorname|mathrm|mathcal|mathbf)/g,"").replace(/[{}]/g,"")
		.replace(/\^?(?:\\top|ᵀ)/g,"⊤").replace(/→|\\to|\\rightarrow/g,"→")
		.replace(/\\(?:int|liminf|limsup|lim|det|tr|ad)/g,M=>M.slice(1))
		.replace(/['′]/g,"'").replace(/(?:\\Vert|‖|\|\|)/g,"∥").replace(/[，。？?、]/g," ");
}

// Preserve operator order and repeated roles, not the literal choice of
// free letters in a formula. Keep function names and upper/lower case.
function formula(S:string)
{
	const Names=new Map<string,string>();
	return S.replace(/(?:liminf|limsup|lim|det|ad|tr|max|min)|[a-zA-Zα-ωΑ-Ω]/g,A=>{
		if(A.length>1) { return A; }
		if(!Names.has(A)) { Names.set(A,(A===A.toUpperCase()?"V":"v")+Names.size); }
		return Names.get(A)!;
	});
}

function lexemes(Text:string)
{
	const Keys=new Map<string,number>();
	for(const [Term] of Text.matchAll(/\p{Script=Han}+|[a-zA-Z]{3,}|[^\p{Script=Han}\s]{3,}/gu))
	{
		if(/\p{Script=Han}/u.test(Term))
		{
			for(let I=0;I<Term.length;I++)
			{
				const A=Term[I];
				if(!stop.has(A)) { Keys.set(A,.5); }
				if(I+1<Term.length && !(stop.has(A)&&stop.has(Term[I+1])))
				{
					const Pair=Term.slice(I,I+2);
					Keys.set(Pair,Generic.test(Pair)?.65:1.6);
				}
				if(I+2<Term.length) { Keys.set(Term.slice(I,I+3),1.45); }
			}
		}
		else if(/^[a-zA-Z]{3,}$/.test(Term)) { Keys.set(Term.toLowerCase(),4); }
		else
		{
			const S=Term.replace(/^.*?[:：]/,"").replace(/[.,;]$/,"");
			if(S.length>=3 && /[∑∫=*'+/|()∥[\]⊤^→-]/.test(S)) { Keys.set("#"+formula(S),9); }
			for(const W of S.match(/lim(?:sup|inf)|det|tr|sup|∫|⊤|∥|∑|\w'|\^-1/g)??[]) { Keys.set(W,2); }
		}
	}
	return Keys;
}

function glossary():Glossary
{
	if(Loaded) { return Loaded; }
	const Postings=new Map<string,Feature>();
	const All=Topics.map(([Name,Gloss],Id)=>{
		const Terms=[Name,...Gloss.split(";")].map(T=>surface(T).toLowerCase());
		for(const K of lexemes([Name,...Gloss.split(";")].map(surface).join(" ")).keys())
		{
			const Prior=Postings.get(K);
			if(Prior) { Prior.Ids.push(Id); }
			else { Postings.set(K,{Ids:[Id],Frequency:1}); }
		}
		return {Name,Terms};
	});
	for(const F of Postings.values()) { F.Frequency=Math.log((Topics.length+1)/F.Ids.length); }
	return Loaded={All,Postings};
}

interface Topic { Name:string; Weight:number; }
const Names=new Set(Topics.map(([Name])=>Name));
const Titles=new Map<string,Set<string>>();
function stem(S:string)
{
	const Base=/^[\u4e00-\u9fffA-Za-z0-9 ]+$/.test(S)?S.replaceAll(" ",""):surface(S);
	return Base.toLowerCase().replace(/(?:定理|法则|公式|判别法|原理|不等式|恒等式|引理|法)$/u,"");
}

// A fuzzy topic hint is not enough to inherit a definition. An explicit
// heading or a distinctive term has to identify it independently. A common
// substring such as 连续 must not map continuity of probability to Heine–Cantor.
export function topic_anchor(Name:string,Headings:readonly string[],Clues:readonly string[])
{
	let Keys=Titles.get(Name);
	if(!Keys)
	{
		Keys=new Set<string>();
		for(const [N,Words] of Topics)
		{
			if(N!==Name) { continue; }
			for(const Word of [N,...Words.split(";")])
			{
				const Key=stem(Word);
				if(Key.length>=2 && !Generic.test(Key)) { Keys.add(Key); }
			}
		}
		Titles.set(Name,Keys);
	}
	if(Headings.includes(Name)||Headings.some(H=>Keys.has(stem(H)))) { return "heading"; }
	if(Clues.some(C=>Keys.has(stem(C)))) { return "clue"; }
	// A longer heading may qualify a known operation ("…的弱导数").
	// Require a whole multi-character name, not a shared single word.
	if(Name.length>=3 && Headings.some(H=>H.includes(Name))) { return "clue"; }
	return "none";
}

export function topics(Input:string,Heading=false):Topic[]
{
	if(Heading && Names.has(Input)) { return [{Name:Input,Weight:1}]; }
	if(!/\p{Script=Han}|[A-Za-z]{3,}|[∑∫∥⊤]|[a-zA-Z]\^/u.test(Input)) { return []; }
	const {All,Postings}=glossary(),Text=surface(Input),Lower=Text.toLowerCase();
	const Scores=new Map<number,number>();
	for(const [W,V] of lexemes(Text))
	{
		const Entry=Postings.get(W);
		if(!Entry) { continue; }
		for(const Id of Entry.Ids) { Scores.set(Id,(Scores.get(Id)??0)+V*Entry.Frequency); }
	}
	const Best:Topic[]=[];
	for(const [Id,Score] of Scores)
	{
		const {Name,Terms}=All[Id];
		let High=0;
		for(const [I,T] of Terms.entries())
		{
			if(T.length<2 || !Lower.includes(T) || Generic.test(T)&&Lower!==T) { continue; }
			High=Math.max(High,T===Lower?(I===0?80:45):Math.min(18,T.length*(I===0?3:2)));
		}
		const Weight=Score+High;
		if(Weight>=7) { Best.push({Name,Weight}); }
	}
	Best.sort((A,B)=>B.Weight-A.Weight);
	const Peak=Best[0]?.Weight;
	if(!Peak || Peak<(Heading?10:9)) { return []; }
	return Best.slice(0,Heading?2:5).filter(T=>T.Weight>=Peak*(Heading?.8:.38))
		.map(T=>({Name:T.Name,Weight:Math.min(1,Peak/(Heading?24:18))*T.Weight/Peak}));
}
