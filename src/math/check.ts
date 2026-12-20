import { Algebra, compare, difference, numeric, show, type Fraction } from "./algebra";
import { check_condition, contradictory, interval_formula, type Verdict } from "./conditions";
import { compact, notation } from "./notation";
import { parse, type Relation } from "./parse";
import { assigned_range, tuple_condition } from "./substitution";

type Predicate={A:Fraction;R:Relation;B:Fraction};
const unknown=(Reason:string):Verdict=>({State:"unknown",Reason,Kind:"unsupported"});

function facts(Input:string)
{
	return notation(Input)
		.replace(/^(?:本题的|这里的|此处的)?(?:压缩常数|压缩系数|步长|系数|参数|取值|取)\s*/,"")
		.replace(/\s*\((?:临界值|初始时刻|临界情形|端点|边界值|临界点)\)$/,"").trim();
}

// Inputs are supplied by the reader or a checked condition in codex-ui,
// never executable code. Only a complete exact assignment binds a name.
function assumptions(Text:string,Engine:Algebra)
{
	const Env=new Map<string,Fraction>(),Constraints:Predicate[]=[];
	const Clauses=Text?Text.split(/[;\n]/):[];
	if(Clauses.length>10) { throw Error("请一次给出不超过十条已知条件。"); }
	const Problem=contradictory(Clauses);
	if(Problem) { throw Error("已知条件中 "+Problem+" 的取值范围互相冲突。"); }
	let Stated=false;
	for(const Clause of Clauses)
	{
		// Legacy receipts sometimes carry a named ratio and its reported
		// value. This checks only the reported value, not the unknown ratio.
		const Given=Clause.replace(/^([a-zA-Zα-ωΑ-Ω](?:_\d+)?)\s*=\s*[A-Za-z]\/[A-Za-z]\s*=\s*(?=[+-]?\d)/,(_,X)=>{Stated=true;return X+"=";});
		const P=parse(interval_formula(compact(Given))??Given);
		if(!P.Relations.length) { throw Error("已知条件请写成 x=2 或 x≠0 这样的形式。"); }
		const First=P.Terms[0];
		let Start=0;
		if(First.Kind==="name" && P.Relations[0]==="=")
		{
			const V=Engine.eval(P.Terms[1],Env);
			if(!numeric(V)) { throw Error("请先给出右侧的数值，变量之间的关系不能代作数值。"); }
			if(Env.has(First.Value)) { throw Error("同一变量有多项赋值，请先核对。"); }
			Env.set(First.Value,V);Start=1;
		}
		for(let I=Start;I<P.Relations.length;I++)
		{
			const A=Engine.eval(P.Terms[I],Env),B=Engine.eval(P.Terms[I+1],Env),R=P.Relations[I];
			if(numeric(A)&&numeric(B))
			{
				if(!compare(difference(A,B),R)) { throw Error("给出的取值或等号链本身不一致，请先核对已知条件。"); }
				continue;
			}
			if(Start || R==="=") { throw Error("只能使用明确的赋值和非零、区间等条件。"); }
			const Delta=Engine.delta(A,B);
			if(!Delta.size && !compare(0n,R)) { throw Error("已知条件本身存在冲突。"); }
			if(["≠","<",">"].includes(R)) { Engine.Guards.push(Delta); }
			Constraints.push({A,B,R});
		}
	}
	if([...Env.keys()].some(V=>Engine.Variables.has(V))) { throw Error("请将数值赋值写在涉及该变量的约束前。"); }
	return {Env,Constraints,Stated};
}

function exact(Goal:string,Given:string):Verdict
{
	const Engine=new Algebra();
	const {Env,Constraints,Stated}=assumptions(Given,Engine);
	const Rule=parse(interval_formula(compact(Goal))??Goal);
	if(!Rule.Relations.length) { return unknown("请用 =、<、≤ 等写出要核验的结论。"); }
	const Terms=Rule.Terms.map(T=>Engine.eval(T,Env));
	if([...Engine.Variables].some(X=>/^[A-ZΑ-Ω]/.test(X)) && Engine.Variables.size>1)
	{ return unknown("不能确定这些大写字母是否代表算子或矩阵，请先给出标量值。"); }
	const Values=[...Env].map(([X,V])=>X+"="+show(V)).join("，");
	const Basis=Values?(Stated?"按所列取值 ":"代入 ")+Values+"，":"";
	let Inconclusive=false,Symbolic=false;
	const Text:string[]=[];
	for(const [I,R] of Rule.Relations.entries())
	{
		const A=Terms[I],B=Terms[I+1];
		if(numeric(A)&&numeric(B))
		{
			const L=show(A),H=show(B);
			if(!compare(difference(A,B),R)) { return {State:"conflict",Kind:"value",Reason:Basis+L+" "+R+" "+H+" 不成立。"}; }
			if(!I) { Text.push(L); }
			Text.push(R,H);continue;
		}
		Symbolic=true;
		const Delta=Engine.delta(A,B);
		if(!Delta.size && compare(0n,R)) { continue; }
		// A free scalar is not a value of the named parameter. A miss
		// (e.g. K=1 for k<1) is no evidence against a specific application.
		if(Given && !Constraints.length || R!=="=" && !Constraints.length)
		{ Inconclusive=true;continue; }
		const Counter=Engine.witness(A,B,R,Constraints);
		if(Counter)
		{
			return {State:"conflict",Kind:"identity",Reason:Basis+"反例："+Counter.Inputs+" 时，"+Counter.Left+" "+R+" "+Counter.Right+" 不成立。"};
		}
		Inconclusive=true;
	}
	if(!Engine.guarded()) { return {State:"gap",Kind:"domain",Reason:"尚未排除分母或非正次幂的底数为零，不能直接约去。"}; }
	if(Inconclusive) { return unknown("还有未确定的变量或条件；没找到反例不能当作证明。"); }
	if(Symbolic) { return {State:"consistent",Kind:"identity",Reason:Basis+"按实标量展开，两边相减后各项系数均为零。"}; }
	return {State:"consistent",Kind:"value",Reason:Basis+Text.join(" ")+" 成立。"};
}

export function check_step(Goal:string,Given=""):Verdict
{
	if(Goal.length>320 || Given.length>320 || !Goal.trim()) { return unknown("请选取不超过 320 字的一步推导。"); }
	const Condition=notation(Goal),Fact=facts(Given);
	if(Given.trim() && !Fact) { return unknown("请补充已知取值。"); }
	try
	{
		return tuple_condition(Condition,Fact)??assigned_range(Condition,Fact)??check_condition(Condition,Fact)??exact(Condition,Fact);
	}
	catch(E) { return unknown(E instanceof Error?E.message:"不支持这一步的记号。"); }
}
