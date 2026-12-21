import type { Dependency } from "./dependencies";
import type { InteractiveSpec } from "./protocol";

export type ReadingPlan="plain"|"conditions"|"tree"|"proof"|"formula"|"explore"|"default";

export interface Branch { Name:string; Depth:number; Via?:Dependency; Repeat:boolean; }
export function basis_tree(Edges:readonly Dependency[],Root?:string)
{
	const ByUse=new Map<string,Dependency[]>(),Bases=new Set<string>();
	for(const E of Edges)
	{
		const List=ByUse.get(E.To)??[];List.push(E);ByUse.set(E.To,List);
		Bases.add(E.From);
	}
	const Roots=[...ByUse.keys()].filter(K=>!Bases.has(K));
	const Rows:Branch[]=[],Seen=new Set<string>();
	function visit(Name:string,Depth:number,Via?:Dependency)
	{
		if(Rows.length>=100) { return; }
		const Repeat=Seen.has(Name);
		Rows.push({Name,Depth,Via,Repeat});
		if(Repeat) { return; }
		Seen.add(Name);
		for(const E of ByUse.get(Name)??[]) { visit(E.From,Depth+1,E); }
	}
	if(Root && ByUse.has(Root)) { visit(Root,0); }
	else { for(const K of Roots) { visit(K,0); } }
	return Rows;
}

// Pick an initial view among validated objects already in this reply.
// Never request a new model turn or infer an edge from a similar title.
export function reading_plan(Question:string,Spec:InteractiveSpec|undefined,Edges:readonly Dependency[]=[]):ReadingPlan
{
	if(!Spec && !Edges.length) { return "default"; }
	if(/纯文本|只(?:要|用)文字|不要(?:图表|交互|组件)|只给(?:出)?答案|一句话|plain text/i.test(Question)) { return "plain"; }
	const Conditional=!!Spec?.focus?.some(F=>F.condition);
	const Formula=!!Spec?.focus?.some(F=>F.formula);
	const Proof=!!Spec?.focus?.some(F=>F.proof);
	if(Conditional && /条件|假设|边界|反例|可否|能否|核实|对吗/.test(Question)) { return "conditions"; }
	if(Spec?.plots.length && /作图|画图|图像|曲线|滑块/.test(Question)) { return "explore"; }
	if(Formula && /展开|化简|代入|怎么算|变形|等号|对照|比较|差异/.test(Question)) { return "formula"; }
	if(Edges.length>=2 && /依赖|根据|依据|来自|用到|哪[个条些].*(?:引理|定理)|证明树/.test(Question)) { return "tree"; }
	if(Proof && /论证|证明|逻辑|推导/.test(Question)) { return "proof"; }
	if(Formula) { return "formula"; }
	if(Edges.length>=2) { return "tree"; }
	if(Proof) { return "proof"; }
	if(Conditional) { return "conditions"; }
	return "default";
}
