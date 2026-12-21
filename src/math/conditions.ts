import { compact, format_order, quantified } from "./notation";

// Textbook comparison only: preserve exact endpoint order without loading
// an expression parser. Compound bounds stay unmatched.
export const variable=/^[a-zA-Zα-ωΑ-Ω](?:_\d{1,4})?$/;
type Relation="="|"<"|"≤"|">"|"≥";
interface Fraction { N:bigint; D:bigint; }

interface End { At:Fraction; Closed:boolean; }
interface Interval { Variable:string; Lower?:End; Upper?:End; }

const reverse:Record<Relation,Relation>={"<":">",">":"<","≤":"≥","≥":"≤","=":"="};
function number(Text:string)
{
	const Match=/^([+-]?\d{1,12})(?:([./])(\d{1,12}))?$/.exec(Text);
	if(!Match) { throw Error("暂不比较含参数的端点。"); }
	const [,Whole,Separator,Tail]=Match;
	if(Separator===".") { return {N:BigInt(Whole+Tail),D:10n**BigInt(Tail.length)}; }
	const D=Separator==="/"?BigInt(Tail):1n;
	if(!D) { throw Error("端点分母为零。"); }
	return {N:BigInt(Whole),D};
}

function difference(A:Fraction,B:Fraction) { return A.N*B.D-B.N*A.D; }

function interval_formula(S:string)
{
	const M=/^([a-zA-Zα-ωΑ-Ω](?:_\d+)?)∈([[(])([^,]+),([^,]+)([\])])$/u.exec(S);
	if(!M) { return; }
	const [,X,Open,A,B,Close]=M;
	const Lower=A==="-∞"&&Open==="("?"":A+(Open==="["?"≤":"<");
	const Upper=/^\+?∞$/.test(B)&&Close===")"?"":(Close==="]"?"≤":"<")+B;
	if(Lower||Upper) { return Lower+X+Upper; }
}

function interval(Text:string):Interval|undefined
{
	const S=compact(Text);
	const Parts=(interval_formula(S)??S).split(/([<≤>≥=])/);
	if(Parts.length!==3 && Parts.length!==5) { return; }
	const Names=Parts.filter(P=>variable.test(P));
	if(Names.length!==1) { return; }
	const X=Names[0],Result:Interval={Variable:X};
	const end=(Op:Relation,N:string)=>{
		const Closed=Op==="≤"||Op==="≥"||Op==="=",At=number(N);
		if(Op===">"||Op==="≥"||Op==="=")
		{
			if(Result.Lower) { throw Error("下界重复。"); }
			Result.Lower={At,Closed};
		}
		if(Op==="<"||Op==="≤"||Op==="=")
		{
			if(Result.Upper) { throw Error("上界重复。"); }
			Result.Upper={At,Closed};
		}
	};
	for(let I=0;I+2<Parts.length;I+=2)
	{
		const R=Parts[I+1] as Relation;
		if(Parts[I]===X) { end(R,Parts[I+2]); }
		else if(Parts[I+2]===X) { end(reverse[R],Parts[I]); }
		else { return; }
	}
	if(empty(Result.Upper,Result.Lower)) { return; }
	return Result;
}
function empty(Upper?:End,Lower?:End)
{
	if(!Upper || !Lower) { return false; }
	const D=difference(Upper.At,Lower.At);
	return D<0n || !D && !(Upper.Closed&&Lower.Closed);
}
function inside(A:Interval,B:Interval)
{
	const within=(E:End|undefined,F:End|undefined,Side:"<"|">")=>{
		if(!F) { return true; }
		if(!E) { return false; }
		const D=difference(E.At,F.At);
		return D===0n ? !E.Closed||F.Closed : Side===">" ? D>0n : D<0n;
	};
	return within(A.Lower,B.Lower,">")&&within(A.Upper,B.Upper,"<");
}

function range_relation(X:Interval,Y:Interval):Comparison
{
	if(X.Variable!==Y.Variable) { return "unknown"; }
	if(empty(X.Upper,Y.Lower)||empty(Y.Upper,X.Lower)) { return "disjoint"; }
	if(inside(X,Y)) { return inside(Y,X)?"same":"stronger"; }
	return inside(Y,X)?"weaker":"overlap";
}

export function contradictory(Clauses:string[])
{
	const Bounds=new Map<string,Interval[]>();
	for(const S of Clauses)
	{
		let X;
		try { X=interval(S); } catch { continue; }
		if(!X) { continue; }
		const Prior=Bounds.get(X.Variable)??[];
		if(Prior.some(Y=>empty(X.Upper,Y.Lower)||empty(Y.Upper,X.Lower))) { return X.Variable; }
		Prior.push(X);Bounds.set(X.Variable,Prior);
	}
}

export type Comparison="same"|"stronger"|"weaker"|"overlap"|"disjoint"|"opposite"|"scope"|"unknown";
// A pair of explicitly opposed predicates on the *same* object. Do not
// infer negation from an arbitrary 不 in a sentence (e.g. 不动点).
function opposite(A:string,B:string)
{
	const S=/^(.*?)(可测|可导|绝对可积|可积|连续|完备|紧|闭|开|稠密|可对角化|独立|满射|单射|双射|线性|凸|正定|正交|连通|有界|收敛|一致收敛|非空|有限|非负|只含零向量)$/u.exec(A);
	if(!S || /[不无非未否若假仅或且但并则]/.test(S[1])) { return false; }
	const Prefix=S[1].replace(/(?:是|为)$/,""),P=S[2];
	const Opposites:Record<string,string[]>={非空:["为空","是空集"],非负:["为负","为负数"],有限:["无限","无穷"],只含零向量:["含非零向量"]};
	return [...Opposites[P]??[],"不"+P,"非"+P,"不是"+P,"并非"+P,"为非"+P,"为不"+P].some(O=>B===Prefix+O);
}
function scope_difference(A:string,B:string)
{
	const L=quantified(A),R=quantified(B);
	if(!L.Body || L.Body!==R.Body || L.Order.length<2 || L.Order.length!==R.Order.length) { return; }
	const ids=(X:typeof L)=>X.Order.map(Q=>format_order([Q])).sort().join(" ");
	if(ids(L)!==ids(R) || new Set(L.Order.map(Q=>Q.Variable)).size!==L.Order.length) { return; }
	for(const Q of L.Order.filter(T=>T.Kind==="∃"))
	{
		const before=(X:typeof L)=>X.Order.slice(0,X.Order.findIndex(T=>T.Variable===Q.Variable)).filter(T=>T.Kind==="∀").map(T=>T.Variable);
		const Left=before(L),Right=before(R);
		if(Right.some(V=>!Left.includes(V))) { return true; }
	}
}

// The order is left compared to right. Matching text never certifies a
// mathematical statement, and the strength of assumptions is not the
// strength of a theorem with unknown conclusions.
export function compare_conditions(Left:string,Right:string):Comparison
{
	if(!Left.trim() || !Right.trim() || Math.max(Left.length,Right.length)>320) { return "unknown"; }
	const A=compact(Left),B=compact(Right);
	if(A===B) { return "same"; }
	if(opposite(A,B)||opposite(B,A)) { return "opposite"; }
	if(scope_difference(A,B)||scope_difference(B,A)) { return "scope"; }
	try
	{
		const X=interval(A),Y=interval(B);
		return X&&Y?range_relation(X,Y):"unknown";
	}
	catch { return "unknown"; }
}
