import { statement } from "../interactive/math-protocol";
import { compare_conditions, contradictory, type Comparison } from "./conditions";
import { compact } from "./notation";
import { variable } from "./parse";

export interface Criteria { Requires:string[]; Conclusion?:string; }
export interface NotationPair { Left:string; Right:string; }
export interface PairRow { Left?:string; Right?:string; Relation:Comparison|"left"|"right"; }
export interface Difference { Rows:PairRow[]; Summary:string; Consequence?:string; }

export function criteria(Text:string,Claim:string):Criteria|undefined
{
	const Values=Text.split(/[\n;；]/u).map(V=>V.trim()).filter(Boolean).map(V=>statement(V));
	if(!Values.length && !Claim.trim()) { return; }
	if(!Values.length || Values.length>12) { throw Error("请填 1 至 12 条条件；清除时两栏都留空。"); }
	if(new Set(Values.map(compact)).size!==Values.length) { throw Error("条件重复，请合并后保存。"); }
	const X=contradictory(Values);
	if(X) { throw Error(X+" 的范围互相冲突，请核对原文。"); }
	return {Requires:Values,...(Claim.trim()?{Conclusion:statement(Claim)}:{})};
}

export function valid_criteria(V:Criteria)
{
	try
	{
		return !!V && Object.keys(V).every(K=>K==="Requires"||K==="Conclusion") &&
			Array.isArray(V.Requires) && V.Requires.length>0 && V.Requires.length<=12 &&
			V.Requires.every(S=>statement(S)===S) && (V.Conclusion===undefined || statement(V.Conclusion)===V.Conclusion);
	}
	catch { return false; }
}

// Rename only a single explicitly linked scalar in an inequality. Never
// rewrite prose, binders, subscripts or collide with a second free letter.
function matched(Left:string,S:string,Map?:NotationPair):Comparison
{
	if(!Map) { return compare_conditions(Left,S); }
	const A=compact(Map.Left),B=compact(Map.Right),Text=compact(S);
	if(A===B || !variable.test(A) || !variable.test(B)) { return compare_conditions(Left,S); }
	const Names=Text.match(/[a-zA-Zα-ωΑ-Ω](?:_\d+)?/g);
	if(Names?.includes(A)) { return "unknown"; }
	const Rename=Names?.length===1 && Names[0]===B && !/[∀∃\p{Script=Han}]/u.test(Text);
	return compare_conditions(Left,Rename?Text.replace(B,A):S);
}

export function differences(A:Criteria,B:Criteria,Map?:NotationPair):Difference
{
	const Remaining=new Set(B.Requires),Rows:PairRow[]=[];
	const Relation=(L:string,R:string)=>matched(L,R,Map);
	const Used=new Set<string>();
	// Prefer an exact match, then only a unique one-to-one correspondence.
	for(const Left of A.Requires)
	{
		const Right=[...Remaining].find(R=>Relation(Left,R)==="same");
		if(Right) { Used.add(Left);Remaining.delete(Right);Rows.push({Left,Right,Relation:"same"}); }
	}
	const Leftovers=A.Requires.filter(L=>!Used.has(L));
	for(const Left of Leftovers)
	{
		const Options=[...Remaining].filter(R=>Relation(Left,R)!=="unknown");
		if(Options.length===1 && Leftovers.filter(L=>Relation(L,Options[0])!=="unknown").length===1)
		{
			const Right=Options[0];
			Remaining.delete(Right);Rows.push({Left,Right,Relation:Relation(Left,Right)});
		}
		else { Rows.push({Left,Relation:"left"}); }
	}
	for(const Right of Remaining) { Rows.push({Right,Relation:"right"}); }
	const States=new Set(Rows.map(R=>R.Relation));
	const Narrow=States.has("stronger"),Wide=States.has("weaker");
	const SameGoal=A.Conclusion && B.Conclusion && compact(A.Conclusion)===compact(B.Conclusion);
	let Summary:string,Consequence:string|undefined;
	if(States.has("opposite")||States.has("disjoint")) { Summary="有条件互斥"; }
	else if(States.has("scope")) { Summary="量词次序不同"; }
	else if(States.has("left")||States.has("right")) { Summary="有条件尚未对应"; }
	else if(States.has("overlap") || Narrow&&Wide) { Summary="两组范围不能逐项包含"; }
	else
	{
		Summary=Narrow?"左侧条件更严":Wide?"右侧条件更严":"列出的条件相同";
		if(Narrow||Wide)
		{
			const Other=Narrow?"右":"左";
			Consequence=SameGoal?"若对象和记号一致，"+Other+"侧版本覆盖的范围至少一样大。":"结论未对齐，只比较条件范围。";
		}
	}
	Rows.sort((L,R)=>Number(L.Relation==="same")-Number(R.Relation==="same"));
	return {Summary,Rows,Consequence};
}
