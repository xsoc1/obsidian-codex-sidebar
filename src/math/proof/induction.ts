import { Algebra, constant, integer, numeric, show, type Fraction } from "../algebra";
import { compact } from "../notation";
import { parse, type Expr } from "../parse";
import { conflict, gap, verified, type Finding } from "./outcome";

// S(k) = c; S(n+1) = F(n,S(n)); target S(n) = T(n).
// Only polynomial recurrences and polynomial proposed solutions over Q.
// Both the initial value and the identity for an arbitrary n are mandatory.
function polynomial(Input:string,Previous=false)
{
	const S=compact(Input);
	if(/[uv]/.test(S)) { throw Error("递推式仅使用 n 和已定义的 S(n)。"); }
	// In a recurrence n is the integer index, not a callable function.
	const Raw=Previous?S.replaceAll("S(n)","(u)"):S;
	const Rule=parse(Raw.replace(/n(?=\()/g,"n*"));
	if(Rule.Relations.length) { throw Error("请在等号右侧填写一个多项式。"); }
	const P=Rule.Terms[0];
	function checked(E:Expr)
	{
		if(E.Kind==="name" && E.Value!=="n" && !(Previous&&E.Value==="u"))
		{ throw Error("归纳只接受关于 n 的多项式和已定义的 S(n)。"); }
		if(E.Kind==="abs"||E.Kind==="d"||E.Kind==="root"||E.Kind==="power"&&E.Exponent<0)
		{ throw Error("归纳暂限多项式递推。"); }
		if("Arg" in E) { checked(E.Arg); }
		if("Left" in E) { checked(E.Left);checked(E.Right); }
	}
	checked(P);
	return P;
}

function calculate(P:Expr,N?:Fraction,Previous?:Fraction)
{
	const E=new Algebra(),Env=new Map<string,Fraction>();
	if(N) { Env.set("n",N); }
	if(Previous) { Env.set("u",Previous); }
	const V=E.eval(P,Env);
	if(!E.guarded() || !constant(V.D)) { throw Error("归纳步骤不能略去含变量分母的定义域。"); }
	return V;
}
function same(A:Fraction,B:Fraction) { return new Algebra().delta(A,B).size===0; }

export class Induction
{
	readonly Start:number;
	private readonly Initial:Fraction;
	private readonly Target:Expr;
	private readonly Recurrence:Expr;
	private readonly Hypothesis:Fraction;
	private readonly Next:Fraction;
	constructor(Givens:string[],Goal:string)
	{
		const Base=/^S\((\d{1,6})\)=(.+)$/.exec(compact(Givens[0]??""));
		const Step=/^S\(n\+1\)=(.+)$/.exec(compact(Givens[1]??""));
		const Result=/^S\(n\)=(.+)$/.exec(compact(Goal));
		if(Givens.length!==2 || !Base || !Step || !Result)
		{ throw Error("归纳请依次写 S(起点) 的值、S(n+1) 的递推式，目标写 S(n) 的通项。"); }
		this.Start=Number(Base[1]);
		this.Initial=calculate(polynomial(Base[2]));
		if(!numeric(this.Initial) || /n/.test(Base[2])) { throw Error("初值需要是常数。"); }
		this.Target=polynomial(Result[1]);
		this.Recurrence=polynomial(Step[1],true);
		this.Hypothesis=calculate(this.Target);
		this.Next=calculate(this.Recurrence,undefined,this.Hypothesis);
	}
	base():Finding
	{
		const V=calculate(this.Target,integer(this.Start));
		return same(V,this.Initial)?verified("起点 n="+this.Start+"，两边都是 "+show(V)+"。"):
			conflict("初值是 "+show(this.Initial)+"，通项在起点却给出 "+show(V)+"。");
	}
	prove(Text:string):Finding
	{
		const Parts=compact(Text).split("=");
		if(Parts.length<2 || Parts.shift()!=="S(n+1)") { return gap("归纳步需要从 S(n+1) 出发。"); }
		for(const R of Parts)
		{
			const V=calculate(polynomial(R,true),undefined,this.Hypothesis);
			if(!same(V,this.Next)) { return conflict("代入归纳假设后，与递推式相减得到非零多项式。"); }
		}
		return verified("代入 S(n) 的表达式后，等式对任意 n 成立。");
	}
	finish():Finding
	{
		const Shift=calculate(this.Target,calculate(polynomial("n+1")));
		return same(Shift,this.Next)?verified("起点成立，递推结果等于通项中把 n 换成 n+1 所得的式子。"):
			conflict("虽然中间等式成立，递推所得与目标在 n+1 处的表达式不同。");
	}
}
