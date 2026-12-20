import { Algebra, constant, type Poly } from "../algebra";
import { interval_formula } from "../conditions";
import { compact } from "../notation";
import { parse, type Expr } from "../parse";
import { Budget, opposite, reverse, type Test } from "./linear";
import { feasible, witness_text, type Feasibility } from "./real";
import { conflict,gap,verified,type Finding,type System } from "./outcome";
import { short_reason } from "./support";

interface Relation extends Test { Sign?:Poly; }
interface Part
{
	When:Test[];
	Needs:Poly[];
	Relations:Relation[];
}

// Split |p| on p≥0 and p<0. Keep the split out of differentiation:
// equality of values at one point is not equality of derivatives there.
function alternatives(Input:Expr[],Work:Budget)
{
	const Arguments=new Map<string,Expr>();
	function substitute(E:Expr,Chosen:number,Protected=false):Expr
	{
		Work.spend();
		if(E.Kind==="abs" || E.Kind==="root" && E.Arg.Kind==="power" && E.Arg.Exponent===2)
		{
			if(Protected) { throw Error("绝对值嵌套或在求导号中，需要另证分段与端点。"); }
			const Arg=E.Kind==="abs"?E.Arg:(E.Arg as Extract<Expr,{Kind:"power"}>).Arg;
			const Key=JSON.stringify(Arg);
			Arguments.set(Key,Arg);
			if(Arguments.size>3) { throw Error("一次最多拆分三个不同的绝对值。"); }
			const I=[...Arguments.keys()].indexOf(Key);
			const Inner=substitute(Arg,Chosen,true);
			return Chosen&(1<<I)?{Kind:"neg",Arg:Inner}:Inner;
		}
		if("Arg" in E) { return {...E,Arg:substitute(E.Arg,Chosen,Protected||E.Kind==="d")}; }
		if("Left" in E) { return {...E,Left:substitute(E.Left,Chosen,Protected),Right:substitute(E.Right,Chosen,Protected)}; }
		return E;
	}
	const Parts:{Expressions:Expr[];When:Test[]}[]=[];
	for(let I=0;I<2**Arguments.size;I++)
	{
		const Expressions=Input.map(E=>substitute(E,I));
		const When:Test[]=[];
		for(const [J,Arg] of [...Arguments.values()].entries())
		{
			const Engine=new Algebra(),A=Engine.eval(Arg,new Map());
			if(Engine.Denominators.length || !constant(A.D)) { throw Error("绝对值内的分式请先单独核对定义域。"); }
			When.push({P:A.N,R:I&(1<<J)?"<":"≥"});
		}
		Parts.push({Expressions,When});
	}
	return Parts;
}

function compile(Text:string,Work:Budget)
{
	const S=interval_formula(compact(Text))??Text;
	const Rule=parse(S);
	if(!Rule.Relations.length) { throw Error("写出一个明确的等式或不等式。"); }
	return alternatives(Rule.Terms,Work).map(({Expressions,When}):Part=>{
		const Engine=new Algebra();
		const Terms=Expressions.map(E=>Engine.eval(E,new Map()));
		if([...Engine.Variables].some(V=>/^[A-ZΑ-Ω]/u.test(V))) { throw Error("标量推导用小写变量，不能把矩阵当作实数。"); }
		const Relations=Rule.Relations.map((R,I):Relation=>{
			const A=Terms[I],B=Terms[I+1];
			const P=Engine.delta(A,B);
			if(R==="=" || R==="≠" || constant(A.D)&&constant(B.D)) { return {P,R}; }
			return {P,R,Sign:Engine.mul(A.D,B.D)};
		});
		for(const P of Engine.Squares) { When.push({P,R:"≥"}); }
		return {When,Needs:Engine.Denominators,Relations};
	});
}

type Worlds=Test[][];
function append(World:Test[],{P,R,Sign}:Relation,True:boolean):Worlds
{
	const Op=True?R:opposite[R];
	if(!Sign) { return [[...World,{P,R:Op}]]; }
	return [[...World,{P:Sign,R:">"},{P,R:Op}],[...World,{P:Sign,R:"<"},{P,R:reverse[Op]}]];
}
function extend(World:Test[],Part:Part,True:boolean)
{
	// The complement of a chain is a disjunction, not a chain of reversed inequalities.
	if(!True) { return Part.Relations.flatMap(R=>append(World,R,false)); }
	let Rows=[World];
	for(const R of Part.Relations) { Rows=Rows.flatMap(W=>append(W,R,true)); }
	return Rows;
}
function small(Worlds:Worlds)
{
	if(Worlds.length>40) { throw Error("需要拆分的符号情形太多，请分段检查。"); }
	return Worlds;
}

function classify(Worlds:Worlds,Work:Budget)
{
	let Result:Feasibility={State:"empty"};
	for(const W of Worlds)
	{
		const F=feasible(W,Work);
		if(F.State==="witness" || F.State==="exists") { return F; }
		if(F.State==="open") { Result=F; }
	}
	return Result;
}

function show(F:Feasibility)
{
	if(F.State==="witness") { return witness_text(F.Point)||undefined; }
}

class DomainIssue extends Error
{
	constructor(readonly Detail:Finding) { super(Detail.Reason); }
}

export class Scalars implements System
{
	constructor(private Work:Budget,private Explain=false,private Worlds:Worlds=[[]]) {}
	branch() { return new Scalars(this.Work,this.Explain,this.Worlds); }
	private split(Text:string,Worlds:Worlds)
	{
		const Parts=compile(Text,this.Work),Allowed:Worlds=[],Rejected:Worlds=[];
		for(const Part of Parts) for(const W of Worlds)
		{
			const Context=W.concat(Part.When);
			// Test poles before introducing the sign of the denominator.
			// Otherwise splitting on the sign would silently discard zero.
			for(const P of Part.Needs)
			{
				const Bad=feasible([...Context,{P,R:"="}],this.Work);
				if(Bad.State!=="empty")
				{
					throw new DomainIssue(gap("须先排除分母或非正次幂的底数为零。",show(Bad)));
				}
			}
			Allowed.push(...extend(Context,Part,true));
			Rejected.push(...extend(Context,Part,false));
			small(Allowed);small(Rejected);
		}
		return {Allowed,Rejected,Parts};
	}
	assume(Text:string)
	{
		this.Worlds=this.split(Text,this.Worlds).Allowed;
	}
	consistent()
	{
		const F=classify(this.Worlds,this.Work);
		if(F.State==="empty") { return conflict("这些条件互相矛盾，不能用空情形核准推导。"); }
		if(F.State==="open") { return gap("尚未确认这些条件能同时满足。"); }
		return verified("条件可同时满足。");
	}
	prove(Text:string):Finding
	{
		try
		{
			const {Rejected,Allowed,Parts}=this.split(Text,this.Worlds);
			const Bad=classify(Rejected,this.Work);
			if(Bad.State==="witness"||Bad.State==="exists")
			{
				return conflict("在已有条件下，这一步可以不成立。",show(Bad));
			}
			if(Bad.State==="open")
			{
				if(classify(Allowed,this.Work).State==="empty") { return conflict("这一步与已知条件不能同时成立。"); }
				return gap("尚不能从先前条件推出这一步，请补出中间关系。");
			}
			// Reuse certified consequences, but do not multiply the number of
			// worlds permanently for a temporary absolute-value/sign split.
			const Before=this.Worlds;
			if(Allowed.length===Before.length) { this.Worlds=Allowed; }
			if(Parts.length>1) { return verified("对绝对值内的式子分正负，所有可行情形都成立。"); }
			if(Parts[0].Needs.length) { return verified("已排除零分母，并按符号核对关系。"); }
			if(Parts[0].Relations.every(R=>!R.P.size)) { return verified("展开后两边之差为零。"); }
			if(this.Explain && Before.length===1 && Parts[0].Relations.length===1)
			{
				const Short=short_reason(Before[0],Parts[0].Relations[0]);
				if(Short) { return verified(Short); }
			}
			return verified("加入这一步的否定后，约束不能同时成立。");
		}
		catch(E) { if(E instanceof DomainIssue) { return E.Detail; } throw E; }
	}
	coverage(Guards:string[])
	{
		let Rest=this.Worlds;
		for(const G of Guards) { Rest=this.split(G,Rest).Rejected; }
		const F=classify(Rest,this.Work);
		if(F.State==="empty") { return verified("各情形覆盖了已知范围。"); }
		return gap(F.State==="open"?"还不能确认所有情形都已覆盖。":"有取值不属于任何一个情形。",show(F));
	}
}
