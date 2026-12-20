import { Algebra, constant, difference, integer, numeric, show, type Fraction } from "./algebra";
import { interval, range_relation, type Verdict } from "./conditions";
import { compact } from "./notation";
import { parse } from "./parse";

function vector(Text:string)
{
	const V=/^\(([^()]+)\)$/.exec(Text)?.[1].split(",");
	if(!V || V.length<2 || V.length>12) { return; }
	const Out:Fraction[]=[],Engine=new Algebra();
	for(const X of V)
	{
		if(!/^[+\-]?\d+(?:[./]\d+)?$/.test(X)) { return; }
		const F=Engine.eval(parse(X).Terms[0],new Map());
		if(!numeric(F)) { return; }
		Out.push(F);
	}
	return Out;
}

// A concrete tuple can establish dimension, non-vanishing and exact
// component equality. It cannot establish an inner product or a norm.
export function tuple_condition(Condition:string,Fact:string):Verdict|undefined
{
	if(!Fact.includes(",") && !Fact.includes("，")) { return; }
	const C=compact(Condition),T=compact(Fact).replace(/^\p{Script=Han}{1,6}不变,/u,"");
	const Claim=/^([a-zA-Zα-ωΑ-Ω](?:_\d+)?)(≠0|=0|∈ℝ(?:\^\{?(\d{1,2})\}?)?|=\(.+\))$/.exec(C);
	if(!Claim) { return; }
	const Given=/^((?:[a-zA-Zα-ωΑ-Ω](?:_\d+)?=)+)(\([^()]+\))(?:;[A-Za-z]\([a-zA-Z],[a-zA-Z]\)=[+-]?\d+(?:[./]\d+)?)?$/.exec(T);
	if(!Given || !Given[1].split("=").includes(Claim[1])) { return; }
	const Values=vector(Given[2]);
	if(!Values) { return; }
	const Result=(Pass:boolean,Reason:string):Verdict=>({Kind:"condition",State:Pass?"consistent":"conflict",Reason});
	const Name=Claim[1];
	if(Claim[2].startsWith("∈"))
	{
		const N=Number(Claim[3]??1);
		return Result(Values.length===N,Name+" 有 "+Values.length+" 个实数分量，要求 "+N+" 个。");
	}
	if(Claim[2]==="≠0" || Claim[2]==="=0")
	{
		const I=Values.findIndex(V=>V.N.size>0);
		return Result((I>=0)===(Claim[2]==="≠0"),I<0?Name+" 的所有分量都是零。":Name+" 的第 "+(I+1)+" 个分量为 "+show(Values[I])+"，向量非零。");
	}
	const Expected=vector(Claim[2].slice(1));
	if(!Expected) { return; }
	if(Expected.length!==Values.length) { return Result(false,"两侧的分量数不同。"); }
	const I=Expected.findIndex((X,I)=>difference(X,Values[I])!==0n);
	return Result(I<0,I<0?"逐项比较，"+Values.length+" 个分量均相同。":"第 "+(I+1)+" 个分量不同。");
}

function signed(V:Fraction)
{
	return difference(V,integer(0))<0n?{N:new Map([["",-(V.N.get("")!)]]),D:V.D}:V;
}
function display(X:Fraction,Y:Fraction,Left:boolean,Right:boolean)
{
	return (Left?"[":"(")+show(X)+", "+show(Y)+(Right?"]":")");
}

// Exact image of a bounded interval under a linear polynomial, optionally
// followed by an absolute value. Endpoints need not be attained. In
// particular |a+bt| can attain zero at an interior point.
export function assigned_range(Condition:string,Fact:string):Verdict|undefined
{
	if(!/[;；由]/.test(Fact)) { return; }
	const T=compact(Fact);
	const Chain=/^([^,;]+),由([^,;]+)得([^,;]+)$/.exec(T);
	const Inputs=Chain?Chain.slice(1,3):T.split(";");
	if(Inputs.length!==2) { return; }
	const Assignment=/^([a-zA-Zα-ωΑ-Ω](?:_\d+)?)=(.+)$/;
	if(!Assignment.test(Inputs[0])) { Inputs.reverse(); }
	const Target=Assignment.exec(Inputs[0]);
	if(!Target || !/[<>≤≥∈]/.test(Inputs[1])) { return; }
	const Wanted=interval(Condition),Domain=interval(Inputs[1]);
	if(!Wanted || !Domain?.Lower || !Domain.Upper || Domain.Variable===Target[1] || Wanted.Variable!==Target[1]) { return; }
	const Statement=parse(Target[2]);
	if(Statement.Relations.length) { return; }
	const Value=Statement.Terms[0],Absolute=Value.Kind==="abs",E=Absolute?Value.Arg:Value;
	const X=Domain.Variable,Engine=new Algebra();
	const P=Engine.eval(E,new Map());
	if(!constant(P.D) || !Engine.guarded() || Engine.Variables.size!==1 || !Engine.Variables.has(X) ||
		[...P.N.keys()].some(K=>K && K!==X)) { return; }
	const image=(V:Fraction)=>Engine.eval(E,new Map([[X,V]]));
	let L=image(Domain.Lower.At),H=image(Domain.Upper.At);
	let A=Domain.Lower.Closed,B=Domain.Upper.Closed;
	if(difference(L,H)>0n) { [L,H,A,B]=[H,L,B,A]; }
	if(!difference(L,H)) { A=B=true; }
	const Subset=(X:ReturnType<typeof interval>)=>{
		if(!X) { return; }
		return range_relation({Variable:X.Variable,Lower:{At:L,Closed:A},Upper:{At:H,Closed:B}},X);
	};
	if(Chain)
	{
		const Arg=Absolute?Target[2].slice(1,-1):Target[2];
		const Out=Chain[3].split(Arg);
		if(Out.length!==2) { return; }
		const Mid=Subset(interval(Out.join("z")));
		if(Mid!=="stronger" && Mid!=="same") { throw Error("给出的中间范围不能由该条件推出。"); }
	}
	const Original=display(L,H,A,B);
	if(Absolute)
	{
		const Zero=integer(0);
		if(difference(H,Zero)<=0n) { [L,H,A,B]=[signed(H),signed(L),B,A]; }
		else if(difference(L,Zero)<0n)
		{
			const Delta=difference(signed(L),H);
			if(Delta>0n) { H=signed(L);B=A; }
			else if(!Delta) { B=A||B; }
			L=Zero;A=true;
		}
	}
	const Relation=Subset(Wanted);
	const State=Relation==="stronger"||Relation==="same"?"consistent":Relation==="disjoint"?"conflict":"gap";
	const Prefix=Absolute?"取绝对值前的范围是 "+Original+"；":"";
	return {State,Kind:"domain",Reason:Prefix+Target[1]+" 的范围是 "+display(L,H,A,B)+
		(State==="gap"?"，有取值不满足条件。":State==="conflict"?"，与条件不相交。":"，满足条件。")};
}
