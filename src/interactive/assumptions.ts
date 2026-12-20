import type { MathSpec, MathNode, ConditionCheck } from "./math-protocol";
import type { MathLink } from "./math-references";

import { check_step } from "../math/check";
import { ApplicationChecker } from "../math/proof/application";
import { compact as normalize } from "../math/notation";
import type { Verdict } from "../math/conditions";

// Keep the old scalar-only API for callers interested in stated values.
export function scalar_check(Condition:string,Fact:string):"conflict"|"consistent"|undefined
{
	const V=check_step(Condition,Fact);
	if(Fact && V.Kind==="value" && (V.State==="consistent" || V.State==="conflict")) { return V.State; }
}

// Prompts for the usual versions only. Do not claim a converse or overrule
// a source-specific variant. In particular, an absent premise is not false.
type Checklist=[RegExp,[RegExp,string][]];
const common:Checklist[]=[
	[/压缩映(?:射|象)|压缩原理|banach(?:不动点|fixedpoint)|contractionmapping/i,[
		[/非空|不为空|≠(?:∅|\\emptyset|\\varnothing)|nonempty/i,"空间非空"],
		[/完备|complete/i,"所用度量下空间完备"],
		[/自映|映入自身|映到自身|映回|自同态|([A-Z])(?:→|\\to)\1|selfmap/,"映射将该空间映回自身"],
		[/严格压缩|压缩映射|严格小于1|<1(?![\d.])|contraction/i,"存在对所有点统一的小于 1 的压缩常数"]
	]],
	[/开映射定理|openmappingtheorem/i,[
		[/banach|完备|巴拿赫/i,"定义域与目标空间均为 Banach 空间"],
		[/线性|linear/i,"映射为线性映射"],
		[/有界|连续|bounded|continuous/i,"算子有界"],
		[/满射|映满|surject|onto/i,"满射到指定的目标空间"]
	]],
	[/(?:支配|控制|主导)收敛定理|dominatedconvergence/i,[
		[/可测|(?:函数列|各项|逐项|f_?n).{0,6}可积|measurable|f_?n.{0,8}integrable/i,"函数列可测"],
		[/(?:几乎处处|殆处|逐点|a\.e\.|pointwise).{0,12}(?:收敛|趋于|→|\\to|converg)|(?:收敛|converg).{0,12}(?:几乎处处|逐点|a\.e\.|pointwise)/i,"几乎处处收敛到所说的极限"],
		[/((?:可积|l\^?1).{0,16}(?:控制|支配|上界|主导)|(?:控制|支配|上界|主导).{0,16}(?:可积|l\^?1))|integrabledomin/i,
			"存在同一个可积函数支配整列的绝对值"]
	]],
	[/(?:hilbert空间|希尔伯特空间|闭子空间)的?正交投影定理/i,[
		[/hilbert|希尔伯特|完备内积/i,"环境空间是 Hilbert 空间"],
		[/闭(?:线性)?子空间|子空间.{0,6}闭|closedsubspace/i,"投影目标是闭线性子空间"]
	]]
];

export type CheckState="missing"|"failed"|"unknown"|"conflict"|"gap"|"unlocated"|"cited"|"reminder";
export interface CheckRow
{
	Condition:string; State:CheckState; Fact?:string; Source?:MathLink;
	Numeric?:ReturnType<typeof scalar_check>;
	Local?:Verdict;
}
export interface Application
{
	Rule:string; Use:string;
	Reason?:string;
	RuleRef?:MathLink; UseRef?:MathLink;
	Rows:CheckRow[];
	Blocked:boolean;
}

function assess(C:ConditionCheck,Rule:MathNode,Visible:ReadonlyMap<string,MathLink>,Engine:ApplicationChecker):CheckRow
{
	const Source=C.by && C.by!==Rule.id?Visible.get(C.by):undefined;
	const Local=C.fact?Engine.check(C.condition,C.fact):undefined;
	const Numeric=Local?.Kind==="value" && (Local.State==="consistent" || Local.State==="conflict")?Local.State:undefined;
	let State:CheckState;
	if(Local?.State==="conflict" || Local?.State==="gap") { State=Local.State; }
	else if(C.status!=="met") { State=C.status; }
	else if(!C.fact) { State="missing"; }
	else if(!Source) { State="unlocated"; }
	// Missing evidence for a numeric bound must not become an approval.
	// A general definition or a theorem about maps still has a source,
	// even when it lies outside the scalar language of the verifier.
	else if(Local?.State==="unknown" && /^(?:[∀∃]|(?:[+\-]?\d+(?:[./]\d+)?[<≤>≥])?[a-zA-Zα-ωΑ-Ω](?:_\d+)?(?:[<≤≠≥>=]|∈[[(]))/u.test(normalize(C.condition)))
	{ State="unknown"; }
	else { State="cited"; }
	return {Condition:C.condition,State,Fact:C.fact,Source,Numeric,Local};
}

export function review_applications(Spec:MathSpec,Visible:ReadonlyMap<string,MathLink>):Application[]
{
	const Nodes=new Map(Spec.nodes.map(N=>[N.id,N]));
	const Engine=new ApplicationChecker();
	const Out:Application[]=[];
	for(const E of Spec.edges)
	{
		const Rule=Nodes.get(E.from)!,Use=Nodes.get(E.to)!;
		const Key=normalize([Rule.label,...Rule.aliases??[]].join(" "));
		const Form=common.find(([Match])=>Match.test(Key));
		const Declared=!!(Rule.requires || E.checks);
		if(!Declared && !(Form && E.kind==="application")) { continue; }
		const Checks=new Map(E.checks?.map(C=>[normalize(C.condition),C]));
		const Rows:CheckRow[]=[];
		if(E.checks && Checks.size!==E.checks.length) { Rows.push({Condition:"同一条件有多项记录，需重新核对",State:"unknown"}); }
		const Inputs=Rule.requires??[];
		if(Declared && !Inputs.length) { Rows.push({Condition:"未列出所用版本的假设",State:"missing"}); }
		for(const Text of Inputs)
		{
			const Id=normalize(Text),C=Checks.get(Id);
			Rows.push(C?assess(C,Rule,Visible,Engine):{Condition:Text,State:"missing"});
			Checks.delete(Id);
		}
		for(const C of Checks.values()) { Rows.push(assess(C,Rule,Visible,Engine)); }
		if(Form)
		{
			const Stated=Inputs.map(normalize).join("；");
			for(const [Match,Hint] of Form[1])
			{
				if(!Match.test(Stated)) { Rows.push({State:"reminder",Condition:Hint}); }
			}
		}
		const RuleRef=Visible.get(E.from),UseRef=Visible.get(E.to);
		if(Declared && (!RuleRef || !UseRef)) { Rows.push({State:"unlocated",Condition:"定理或使用处没有本轮可定位的原文"}); }
		const Blocked=Declared && (!RuleRef || !UseRef || Rows.some(R=>R.State!=="cited"));
		Out.push({Rule:Rule.label,Use:Use.label,Reason:E.reason,RuleRef,UseRef,Rows,Blocked});
	}
	return Out;
}
