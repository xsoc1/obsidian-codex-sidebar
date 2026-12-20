import { Algebra, compare, constant, gcd, type Poly } from "../algebra";
import { Budget, evaluate, key, linear, negative, normalize, print, rat, type Bound, type Point, type Test } from "./linear";

export type Feasibility=
	|{State:"empty"}
	|{State:"witness";Point:Point}
	|{State:"exists"} // existence certified without a rational point
	|{State:"open"}; // no contradiction, but no certified model either
const Empty:Feasibility={State:"empty"};
const zero=rat(0n);
const degree=(K:string)=>K?K.split(":").length:0;
const affine=(P:Poly)=>[...P.keys()].every(K=>!K.includes(":"));

export function witness_text(X:Point)
{
	return [...X].map(([K,V])=>K+"="+print(V)).join("，");
}

function variables(Tests:Test[])
{
	const Names=new Set<string>();
	for(const {P} of Tests) for(const K of P.keys())
	{ if(K) { for(const X of K.split(":")) { Names.add(X); } } }
	if(Names.size>8) { throw Error("请一次核验不超过八个实变量。"); }
	return [...Names];
}

function rows(Tests:Test[])
{
	const Output:Bound[]=[];
	for(const {P,R} of Tests)
	{
		if(R==="≠") { throw Error("非零条件还没有分支。"); }
		if(R==="=" || R===">" || R==="≥") { Output.push({P,Strict:R===">"}); }
		if(R==="=" || R==="<" || R==="≤") { Output.push({P:negative(P),Strict:R==="<"}); }
	}
	return Output;
}

// Twice the homogenized quadratic form. A positive pivot reduces the
// remaining matrix by a positive multiple of its Schur complement. A
// zero pivot is usable only when its entire row is zero.
function nonnegative(P:Poly)
{
	const Names=new Map([["",0]]);
	for(const K of P.keys())
	{
		if(degree(K)>2) { return false; }
		for(const V of K.split(":")) { if(!Names.has(V)) { Names.set(V,Names.size); } }
	}
	const M=Array.from(Names,()=>Array<bigint>(Names.size).fill(0n));
	for(const [K,V] of P)
	{
		const [A,B=""]=K.split(":"),I=Names.get(A)!,J=Names.get(B)!;
		M[I][J]+=V;M[J][I]+=V;
	}
	for(let K=0;K<M.length;K++)
	{
		const Pivot=M[K][K];
		if(Pivot<0n) { return false; }
		if(!Pivot)
		{
			if(M[K].slice(K+1).some(X=>X!==0n)) { return false; }
			continue;
		}
		let G=0n;
		for(let I=K+1;I<M.length;I++) for(let J=K+1;J<M.length;J++)
		{
			const X=Pivot*M[I][J]-M[I][K]*M[K][J];
			if(X>(1n<<1024n) || X<-(1n<<1024n)) { return false; }
			M[I][J]=X;G=gcd(G,X);
		}
		if(G>1n) for(let I=K+1;I<M.length;I++) for(let J=K+1;J<M.length;J++) { M[I][J]/=G; }
	}
	return true;
}

// Add only necessary consequences: squares, products of known bounds
// (strict only with two strict factors), and multiples of known equations.
// Treating unrelated monomials as independent can lose proofs, not create one.
function strengthened(Tests:Test[],Bounds:Bound[],Names:string[],Work:Budget)
{
	const Additions=new Map<string,Bound>(),Engine=new Algebra();
	const add=(P:Poly,Strict=false)=>{
		const Reduced=normalize(P),Id=key(Reduced);
		if(!Additions.has(Id) || Strict) { Additions.set(Id,{P:Reduced,Strict}); }
	};
	let Degree=0;
	for(const {P} of Tests)
	{
		if(affine(P)) { continue; }
		if(nonnegative(P)) { add(P); }
		else if(nonnegative(negative(P))) { add(negative(P)); }
		for(const K of P.keys())
		{
			Degree=Math.max(Degree,degree(K));
			if(!K) { continue; }
			const Group=K.split(":");
			if(Group.length%2===0 && Group.every((V,I)=>V===Group[I^1])) { add(new Map([[K,1n]])); }
		}
	}
	const Linear=Bounds.filter(B=>affine(B.P));
	const Equalities=Tests.filter(T=>T.R==="=");
	const Powers=Names.map(X=>new Map([[X,1n]]));
	for(const {P} of Equalities)
	{
		const D=Math.max(...[...P.keys()].map(degree));
		if(D>=Degree) { continue; }
		for(const [I,V] of Powers.entries())
		{
			const PV=Engine.mul(P,V);
			add(PV);add(negative(PV));
			if(D+2<=Degree) for(const W of Powers.slice(I))
			{
				const Q=Engine.mul(PV,W);
				add(Q);add(negative(Q));
			}
		}
	}
	for(const [I,A] of Linear.entries()) for(const B of Linear.slice(I))
	{
		Work.spend();
		if(A.P.size+B.P.size>10) { continue; }
		add(Engine.mul(A.P,B.P),A.Strict && B.Strict);
	}
	return Bounds.concat([...Additions.values()]);
}

function verify(Tests:Test[],X:Point,Work:Budget)
{
	return Tests.every(T=>compare(evaluate(T.P,X,Work)[0],T.R));
}

function example(Tests:Test[],Names:string[],Relaxed:Point,Work:Budget):Feasibility
{
	const X:Point=new Map(Names.map(V=>[V,Relaxed.get(V)??zero]));
	if(verify(Tests,X,Work)) { return {State:"witness",Point:X}; }
	return {State:"open"};
}

function seek(Tests:Test[],Names:string[],Work:Budget):Feasibility
{
	const Values=[zero,rat(1n),rat(-1n),rat(2n),rat(-2n),rat(1n,2n),rat(-1n,2n),rat(3n,5n),rat(4n,5n)];
	const X:Point=new Map();
	let Below=false,Above=false;
	const Eq=Tests.find(T=>T.R==="=");
	const OneEquation=Names.length===1 && Eq && Tests.every(T=>T===Eq || T.R==="≥"&&nonnegative(T.P));
	for(let I=0;I<Values.length**Math.min(2,Names.length);I++)
	{
		for(const [J,K] of Names.entries())
		{
			const Index=J===0?I:J===1?Math.floor(I/Values.length):I+J;
			X.set(K,Values[Index%Values.length]);
		}
		if(verify(Tests,X,Work)) { return {State:"witness",Point:X}; }
		if(OneEquation)
		{
			const V=evaluate(Eq.P,X,Work)[0];Below||=V<0n;Above||=V>0n;
			// The intermediate value theorem applies to a single real
			// polynomial with no additional restrictions on the root.
			if(Below && Above) { return {State:"exists"}; }
		}
	}
	return {State:"open"};
}

function decide(Tests:Test[],Work:Budget,Seek:boolean):Feasibility
{
	const Names=variables(Tests),B=rows(Tests);
	const Relaxed=linear(B,Work);
	if(!Relaxed) { return Empty; }
	const Candidate=example(Tests,Names,Relaxed,Work);
	if(Candidate.State==="witness") { return Candidate; }
	const Tight=linear(strengthened(Tests,B,Names,Work),Work);
	if(!Tight) { return Empty; }
	const Second=example(Tests,Names,Tight,Work);
	if(!Seek || Second.State==="witness") { return Second; }
	return seek(Tests,Names,Work);
}

export function feasible(Facts:readonly Test[],Work:Budget,Seek=true):Feasibility
{
	const Seen=new Set<string>(),Tests:Test[]=[];
	for(const T of Facts)
	{
		Work.spend(T.P.size+1);
		if(constant(T.P))
		{
			if(!compare(T.P.get("")??0n,T.R)) { return Empty; }
			continue;
		}
		const P=normalize(T.P),Id=key(P)+T.R;
		if(!Seen.has(Id)) { Tests.push({P,R:T.R});Seen.add(Id); }
	}
	const Split=(From:number):Feasibility=>{
		const I=Tests.findIndex((T,J)=>J>=From && T.R==="≠");
		if(I<0) { return decide(Tests,Work,Seek); }
		const T=Tests[I];
		Tests[I]={P:T.P,R:">"};const A=Split(I+1);
		if(A.State==="witness") { Tests[I]=T;return A; }
		Tests[I]={P:T.P,R:"<"};const B=Split(I+1);Tests[I]=T;
		if(B.State==="witness"||A.State==="empty") { return B; }
		return B.State==="empty"?A:{State:"open"};
	};
	return Split(0);
}
