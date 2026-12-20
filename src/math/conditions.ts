import { Algebra, compare, difference, numeric, type Fraction } from "./algebra";
import { compact, format_order, quantified } from "./notation";
import { parse, variable, type Relation } from "./parse";

export interface Verdict
{
	State:"consistent"|"conflict"|"gap"|"match"|"unknown";
	Reason:string;
	Kind:"value"|"identity"|"condition"|"scope"|"domain"|"unsupported";
}

interface End { At:Fraction; Closed:boolean; }
interface Interval { Variable:string; Lower?:End; Upper?:End; }

const reverse:Record<Relation,Relation>={"<":">",">":"<","≤":"≥","≥":"≤","=":"=","≠":"≠"};
function number(Text:string)
{
	if(!/^[+-]?\d{1,12}(?:[./]\d{1,12})?$/.test(Text)) { throw Error("暂不比较含参数的端点。"); }
	const F=new Algebra().eval(parse(Text).Terms[0],new Map());
	if(!numeric(F)) { throw Error("需要有理数端点。"); }
	return F;
}

export function interval_formula(S:string)
{
	const M=/^([a-zA-Zα-ωΑ-Ω](?:_\d+)?)∈([[(])([^,]+),([^,]+)([\])])$/u.exec(S);
	if(!M) { return; }
	const [,X,Open,A,B,Close]=M;
	const Lower=A==="-∞"&&Open==="("?"":A+(Open==="["?"≤":"<");
	const Upper=/^\+?∞$/.test(B)&&Close===")"?"":(Close==="]"?"≤":"<")+B;
	if(Lower||Upper) { return Lower+X+Upper; }
}

export function interval(Text:string):Interval|undefined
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
	const within=(E:End|undefined,F:End|undefined,Side:Relation)=>{
		if(!F) { return true; }
		if(!E) { return false; }
		const D=difference(E.At,F.At);
		return compare(D,Side) || !D && (!E.Closed||F.Closed);
	};
	return within(A.Lower,B.Lower,">")&&within(A.Upper,B.Upper,"<");
}

export function range_relation(X:Interval,Y:Interval):Comparison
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
		const Additional=Right.find(V=>!Left.includes(V));
		if(Additional) { return {Needed:Q.Variable,Depends:Additional}; }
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

export function check_condition(Condition:string,Fact:string):Verdict|undefined
{
	if(!Fact) { return; }
	const A=compact(Condition),B=compact(Fact);
	const Kind="condition";
	const Difference=scope_difference(A,B);
	if(Difference)
	{
		const {Needed,Depends}=Difference;
		return {State:"gap",Kind:"scope",Reason:"已给条件允许 "+Needed+" 随 "+Depends+" 变化，要求却需先选定 "+Needed+"。还缺统一选取的依据。"};
	}
	if(opposite(A,B)||opposite(B,A)) { return {State:"conflict",Kind,Reason:"条件与所给事实对同一对象作出了相反陈述。"}; }
	if(A===B && (/^∀|^∃/.test(A)||/\p{Script=Han}/u.test(A)))
	{ return {State:"match",Kind,Reason:"条件与事实文字相同，仍需查看依据。"}; }
	// A literal assignment is handled by exact substitution, not text.
	if(/^[a-zA-Zα-ωΑ-Ω](?:_\d+)?=/.test(B)) { return; }
	switch(compare_conditions(Condition,Fact))
	{
		case "disjoint":return {State:"conflict",Kind:"domain",Reason:"两组取值范围没有交集。"};
		case "stronger":case "overlap":return {State:"gap",Kind:"domain",Reason:"所给范围还允许条件以外的取值，不能据此使用这一步。"};
		case "weaker":return {State:"consistent",Kind:"domain",Reason:"比较端点和开闭性，已给范围包含在要求范围内。"};
		case "same":if(interval_formula(A) || /[<>≤≥]/.test(A)) { return {State:"match",Kind,Reason:"条件表述或范围相同，仍需查看依据。"}; }
	}
}
