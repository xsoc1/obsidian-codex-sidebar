import { compare, gcd, type Poly } from "../algebra";
import type { Relation } from "../parse";

// P R 0, with integer coefficients and a constant at key "". A monomial
// can temporarily be a free coordinate in the linear relaxation. A point of
// that relaxation is NOT a counterexample until the products are rechecked.
export interface Test { P:Poly; R:Relation; }
export interface Bound { P:Poly; Strict:boolean; }
export type Rat=readonly [bigint,bigint];
export type Point=Map<string,Rat>;
export const opposite:Record<Relation,Relation>={"=":"≠","≠":"=","<":"≥","≤":">",">":"≤","≥":"<"};
export const reverse:Record<Relation,Relation>={"=":"=","≠":"≠","<":">","≤":"≥",">":"<","≥":"≤"};

export class Budget
{
	private Left=65000;
	spend(N=1)
	{
		this.Left-=N;
		if(this.Left<0) { throw Error("分支或消元量太大，请分段核验。"); }
	}
}

const Limit=1n<<1024n;
function checked(X:bigint)
{
	if(X<=-Limit||X>=Limit) { throw Error("消元系数过大，未作浮点近似。"); }
	return X;
}
const Zero:Rat=[0n,1n];
export function rat(N:bigint,D=1n):Rat
{
	if(!D) { throw Error("分母不能为零。"); }
	if(!N) { return Zero; }
	const G=gcd(N,D)*(D<0n?-1n:1n);
	return [checked(N/G),checked(D/G)];
}
const plus=([A,B]:Rat,[C,D]:Rat)=>rat(A*D+B*C,B*D);
const times=([A,B]:Rat,[C,D]:Rat)=>rat(A*C,B*D);
const cmp=([A,B]:Rat,[C,D]:Rat)=>A*D-B*C;
export const print=([N,D]:Rat)=>String(N)+(D===1n?"":"/"+D);

export function negative(P:Poly):Poly
{
	return new Map([...P].map(([K,A])=>[K,-A]));
}

// Exact substitution back into the original polynomials.
export function evaluate(P:Poly,X:Point,Budget:Budget)
{
	let S=Zero;
	for(const [K,A] of P)
	{
		let W=rat(A);
		if(K) for(const V of K.split(":"))
		{
			Budget.spend();W=times(W,X.get(V)??Zero);
			if(!W[0]) { break; }
		}
		S=plus(S,W);
	}
	return S;
}

export function normalize(P:Poly)
{
	let G=0n;
	for(const A of P.values()) { G=gcd(A,G);if(G===1n) { break; } }
	if(G<=1n) { return P; }
	return new Map([...P].map(([K,A])=>[K,A/G]));
}
export const key=(P:Poly)=>[...P.keys()].sort().map(K=>K+"="+P.get(K)).join(";");

function subtract(A:Poly,B:Poly,K:string)
{
	// A has a positive coefficient, B a negative one. Form a positive
	// linear combination, so strictness survives if either bound is strict.
	const U=A.get(K)!,V=-B.get(K)!,D=gcd(U,V);
	const P:Poly=new Map();
	for(const [Name,X] of A) { if(Name!==K) { P.set(Name,checked(X*(V/D))); } }
	for(const [Name,X] of B)
	{
		if(Name===K) { continue; }
		const C=checked((P.get(Name)??0n)+X*(U/D));
		if(C) { P.set(Name,C); } else { P.delete(Name); }
	}
	return normalize(P);
}

interface LimitAt { At:Rat; Open:boolean; }
function extremum(Rows:Bound[],K:string,X:Point,Lower:boolean)
{
	let Best:LimitAt|undefined;
	for(const {P,Strict} of Rows)
	{
		let S=Zero;
		for(const [Name,A] of P)
		{
			// Coordinates which disappeared with a one-sided bound are free.
			if(Name!==K) { S=plus(S,Name?times(X.get(Name)??Zero,[A,1n]):[A,1n]); }
		}
		const At=rat(-S[0],S[1]*P.get(K)!);
		const Order=Best?cmp(At,Best.At):0n;
		if(!Best || (Lower?Order>0n:Order<0n)) { Best={At,Open:Strict}; }
		else if(!Order && Strict) { Best.Open=true; }
	}
	return Best;
}

function interval_point(L?:LimitAt,H?:LimitAt):Rat
{
	if(L && H) { return times(plus(L.At,H.At),[1n,2n]); }
	if(L) { return L.Open?plus(L.At,[1n,1n]):L.At; }
	if(H) { return H.Open?plus(H.At,[-1n,1n]):H.At; }
	return Zero;
}

// Fourier–Motzkin with minimum-fill variable choice. Only an empty
// relaxation certifies inconsistency. Exceeding the budget throws instead.
export function linear(Rows:readonly Bound[],Work:Budget):Point|undefined
{
	let Pending=Rows;
	const Stack:{K:string;Low:Bound[];High:Bound[]}[]=[];
	while(Pending.length)
	{
		const Distinct=new Map<string,Bound>();
		const Counts=new Map<string,[number,number]>();
		for(const Row of Pending)
		{
			const {P,Strict}=Row;
			Work.spend(P.size+1);
			if(!P.size || P.size===1 && P.has(""))
			{
				if(!compare(P.get("")??0n,Strict?">":"≥")) { return; }
				continue;
			}
			const Id=key(P);
			if(Distinct.has(Id)) { if(Strict) { Distinct.set(Id,Row); } continue; }
			Distinct.set(Id,Row);
			for(const [Name,A] of P)
			{
				if(!Name) { continue; }
				const Count=Counts.get(Name)??[0,0];
				Count[A>0n?0:1]++;Counts.set(Name,Count);
			}
		}
		if(!Counts.size) { break; }
		let K="",Fill=Infinity;
		for(const [Name,[L,H]] of Counts)
		{
			if(L*H<Fill) { K=Name;Fill=L*H; }
		}
		if(Fill>400 || Stack.length>=48) { throw Error("独立约束过多，请分段核验。"); }
		const Low:Bound[]=[],High:Bound[]=[],Rest:Bound[]=[];
		for(const Row of Distinct.values())
		{
			const N=Row.P.get(K)??0n;
			(N===0n?Rest:N>0n?Low:High).push(Row);
		}
		for(const A of Low) for(const B of High)
		{
			Work.spend(A.P.size+B.P.size);
			Rest.push({P:subtract(A.P,B.P,K),Strict:A.Strict||B.Strict});
		}
		Stack.push({K,Low,High});Pending=Rest;
	}
	const X:Point=new Map();
	for(const {K,Low,High} of Stack.reverse())
	{
		X.set(K,interval_point(extremum(Low,K,X,true),extremum(High,K,X,false)));
	}
	return X;
}
