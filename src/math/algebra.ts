import type { Expr, Relation } from "./parse";

// Monomial keys are sorted lists, with repetition, of independent real
// scalars. Fractions are never cancelled across a possibly vanishing factor.
export type Poly=Map<string,bigint>;
export interface Fraction { N:Poly; D:Poly; }
export type Values=ReadonlyMap<string,Fraction>;
const one:Poly=new Map([["",1n]]);
const scalar=(N:bigint):Poly=>N?new Map([["",N]]):new Map();
export const integer=(N:number):Fraction=>({N:scalar(BigInt(N)),D:one});
export const constant=(P:Poly)=>!P.size || P.size===1&&P.has("");
export const numeric=(F:Fraction)=>constant(F.N)&&constant(F.D);
const value=(P:Poly)=>P.get("")??0n;
const abs=(N:bigint)=>N<0n?-N:N;
const limit=1n<<512n;
export function gcd(A:bigint,B:bigint)
{
	A=abs(A);B=abs(B);
	while(B) { [A,B]=[B,A%B]; }
	return A;
}
function small(N:bigint)
{
	if(abs(N)>=limit) { throw Error("系数过大，请拆开核验。"); }
	return N;
}
function set(P:Poly,Key:string,V:bigint)
{
	if(V) { P.set(Key,small(V)); } else { P.delete(Key); }
	if(P.size>100) { throw Error("展开项数超过本地限制。"); }
}
function root(N:bigint)
{
	if(N<0n) { throw Error("实数域内不能对负数取平方根。"); }
	if(N===0n) { return 0n; }
	let A=1n<<BigInt(Math.ceil(N.toString(2).length/2));
	for(let B=(A+N/A)/2n;B<A;B=(A+N/A)/2n) { A=B; }
	if(A*A!==N) { throw Error("平方根不是有理数，未作近似判定。"); }
	return A;
}
function rational(N:bigint,D:bigint):Fraction
{
	if(!D) { throw Error("分母为零，当前取值没有定义。"); }
	const G=gcd(N,D)*(D<0n?-1n:1n);
	return {N:scalar(small(N/G)),D:scalar(small(D/G))};
}

export function show(F:Fraction)
{
	const N=String(value(F.N)),D=value(F.D);
	return D===1n?N:N+"/"+D;
}
export function compare(A:bigint,R:Relation)
{
	switch(R)
	{
		case "=":return A===0n;
		case "≠":return A!==0n;
		case "<":return A<0n;
		case ">":return A>0n;
		case "≤":return A<=0n;
		case "≥":return A>=0n;
	}
}
export function difference(A:Fraction,B:Fraction)
{
	return value(A.N)*value(B.D)-value(B.N)*value(A.D);
}
export function nonzero(F:Fraction) { return F.N.size>0; }

function proportional(A:Poly,B:Poly)
{
	if(!A.size || A.size!==B.size) { return false; }
	const [K,X]=A.entries().next().value!,Y=B.get(K);
	if(!Y) { return false; }
	for(const [Key,C] of A) { if(C*Y!==X*(B.get(Key)??0n)) { return false; } }
	return true;
}
function partial(P:Poly,X:string)
{
	const R:Poly=new Map();
	for(const [K,C] of P)
	{
		const Names=K.split(":"),At=Names.indexOf(X);
		if(At<0) { continue; }
		const Power=Names.filter(N=>N===X).length;
		Names.splice(At,1);set(R,Names.join(":"),C*BigInt(Power));
	}
	return R;
}

export class Algebra
{
	private Remaining=9000;
	readonly Denominators:Poly[]=[];
	readonly Squares:Poly[]=[];
	readonly Variables=new Set<string>();
	readonly Guards:Poly[]=[];
	mul(A:Poly,B:Poly)
	{
		if(A===one || B===one) { return A===one?B:A; }
		this.Remaining-=A.size*B.size;
		if(this.Remaining<0) { throw Error("这一步的展开量过大，请拆开核验。"); }
		const R:Poly=new Map();
		for(const [L,X] of A) for(const [K,Y] of B)
		{
			const Key=L&&K?(L+":"+K).split(":").sort().join(":"):L||K;
			if(Key.length>192) { throw Error("次数过高。"); }
			set(R,Key,(R.get(Key)??0n)+X*Y);
		}
		return R;
	}
	private sum(A:Poly,B:Poly,Sign:bigint)
	{
		const R=new Map(A);
		for(const [K,C] of B) { set(R,K,(R.get(K)??0n)+Sign*C); }
		return R;
	}
	private fraction(N:Poly,D:Poly):Fraction
	{
		if(!D.size) { throw Error("分母为零，当前取值没有定义。"); }
		if(!constant(D)) { return {N,D}; }
		if(constant(N)) { return rational(value(N),value(D)); }
		if(value(D)<0n) { return {N:this.mul(N,scalar(-1n)),D:scalar(-value(D))}; }
		return {N,D};
	}
	private power(A:Poly,N:number)
	{
		let Result=one;
		for(let I=0;I<N;I++) { Result=this.mul(Result,A); }
		return Result;
	}
	delta(A:Fraction,B:Fraction) { return this.sum(this.mul(A.N,B.D),this.mul(B.N,A.D),-1n); }
	guarded() { return this.Denominators.every(D=>this.Guards.some(G=>proportional(D,G))); }

	private require(P:Poly)
	{
		if(!P.size) { throw Error("零不能作分母，也不能在这里取零次幂或负次幂。"); }
		if(!constant(P)) { this.Denominators.push(P); }
	}
	private divisor(E:Expr,Env:Values):Fraction
	{
		// Keep product factors separate so x≠0 and x≠1 suffice for x(x−1).
		if(E.Kind==="power" && E.Exponent>0)
		{
			const A=this.divisor(E.Arg,Env);
			return this.fraction(this.power(A.N,E.Exponent),this.power(A.D,E.Exponent));
		}
		if(E.Kind==="*")
		{
			const A=this.divisor(E.Left,Env),B=this.divisor(E.Right,Env);
			return this.fraction(this.mul(A.N,B.N),this.mul(A.D,B.D));
		}
		const F=this.eval(E,Env);this.require(F.N);return F;
	}

	eval(E:Expr,Env:Values):Fraction
	{
		if(--this.Remaining<0) { throw Error("请把推导拆成较短的步骤再核验。"); }
		switch(E.Kind)
		{
			case "number":{
				const [A,B=""]=E.Value.split(".");
				return rational(BigInt(A+B),10n**BigInt(B.length));
			}
			case "name":{
				const Known=Env.get(E.Value);
				if(Known) { return Known; }
				this.Variables.add(E.Value);
				if(this.Variables.size>8) { throw Error("请一次核验不超过八个变量。"); }
				return {N:new Map([[E.Value,1n]]),D:one};
			}
			case "d":{
				if(Env.has(E.Variable)) { throw Error("请先写出导数，再代入求导变量。"); }
				const A=this.eval(E.Arg,Env);
				if(!constant(A.D))
				{
					const P=this.mul(partial(A.N,E.Variable),A.D);
					const Q=this.mul(A.N,partial(A.D,E.Variable));
					const D=this.mul(A.D,A.D);
					this.Squares.push(D);
					return this.fraction(this.sum(P,Q,-1n),D);
				}
				return this.fraction(partial(A.N,E.Variable),A.D);
			}
			case "power":{
				const A=this.eval(E.Arg,Env),N=Math.abs(E.Exponent);
				if(E.Exponent<=0) { this.require(A.N); }
				const P=this.power(A.N,N),Q=this.power(A.D,N);
				if(N%2===0)
				{
					if(!constant(P)) { this.Squares.push(P); }
					if(!constant(Q)) { this.Squares.push(Q); }
				}
				return E.Exponent<0?this.fraction(Q,P):this.fraction(P,Q);
			}
			case "neg":{
				const A=this.eval(E.Arg,Env);return this.fraction(this.mul(A.N,scalar(-1n)),A.D);
			}
			case "root":case "abs":{
				const A=this.eval(E.Arg,Env);
				if(!numeric(A)) { throw Error("平方根和绝对值需要先代入具体数值。"); }
				const N=value(A.N),D=value(A.D);
				return E.Kind==="abs"?rational(abs(N),D):rational(root(N),root(D));
			}
			default:{
				const A=this.eval(E.Left,Env),B=E.Kind==="/"?this.divisor(E.Right,Env):this.eval(E.Right,Env);
				if(E.Kind==="*") { return this.fraction(this.mul(A.N,B.N),this.mul(A.D,B.D)); }
				if(E.Kind==="/") { return this.fraction(this.mul(A.N,B.D),this.mul(A.D,B.N)); }
				return this.fraction(this.sum(this.mul(A.N,B.D),this.mul(A.D,B.N),E.Kind==="+"?1n:-1n),this.mul(A.D,B.D));
			}
		}
	}

	// Witnesses are used only for rejection. No finite set of samples
	// establishes an identity, an inequality or the applicability of a rule.
	witness(A:Fraction,B:Fraction,R:Relation,Predicates:{A:Fraction;B:Fraction;R:Relation}[])
	{
		const Names=[...this.Variables];
		const trials=[0,1,-1,2,-2,3,-3,5,-5];
		for(let I=0;I<24;I++)
		{
			const Inputs=new Map(Names.map((Name,J)=>[Name,trials[(I+(I>2?J*2:0))%trials.length]]));
			const at=(P:Poly)=>{
				let Result=0n;
				for(const [K,C] of P)
				{
					if(--this.Remaining<0) { throw Error("反例搜索已达到本地计算上限。"); }
					let V=C;
					if(K) { for(const X of K.split(":")) { V*=BigInt(Inputs.get(X)!); } }
					Result+=V;
				}
				return Result;
			};
			const test=(P:Fraction,Q:Fraction,Op:Relation)=>{
				const D=at(P.D),H=at(Q.D);
				return compare((at(P.N)*H-at(Q.N)*D)*(D*H<0n?-1n:1n),Op);
			};
			if(this.Denominators.some(P=>!at(P)) || !Predicates.every(P=>test(P.A,P.B,P.R)) || test(A,B,R)) { continue; }
			const Val=(P:Fraction)=>show(rational(at(P.N),at(P.D)));
			return {Inputs:[...Inputs].map(([X,V])=>X+"="+V).join("，"),Left:Val(A),Right:Val(B)};
		}
	}
}
