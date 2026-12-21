import { math_label, section_first } from "./math-labels";
import { data_list, data_record } from "./validation";

export const relation_kinds={basis:"依据",condition:"条件",application:"应用",step:"推导步骤"} as const;
export type RelationKind=keyof typeof relation_kinds;
export interface Concept
{
	aliases?:string[];
	terms?:string[];
	symbols?:{symbol:string;meaning:string}[];
}
export interface MathNode extends Concept
{
	id:string;
	label:string;
	page?:number;
	through?:number;
	owner?:string;
	requires?:string[];
}
// Read old v1 payloads without rejecting the rest of the answer or treating
// the model's status as evidence. New answers use ordinary navigation edges.
interface LegacyCheck
{
	condition:string;
	status:"met"|"missing"|"unknown"|"failed";
	fact?:string;
	by?:string;
}
export interface MathEdge { from:string; to:string; kind:RelationKind; reason?:string; checks?:LegacyCheck[]; }
export interface MathSpec { nodes:MathNode[]; edges:MathEdge[]; }

function identifier(Value:unknown):string
{
	if(typeof Value!=="string" || !/^[A-Za-z][\w-]{0,31}$/.test(Value)) { throw Error("数学条目 ID 无效"); }
	return Value;
}

function page(Value:unknown):number
{
	if(typeof Value!=="number" || !Number.isSafeInteger(Value) || Value<1 || Value>10000) { throw Error("数学条目需要实际 PDF 页码"); }
	return Value;
}

// These are plain, short search terms. Never render model-supplied metadata
// as HTML, executable markup, links, paths or a second source document.
export function term(Value:unknown,Limit=40):string
{
	if(typeof Value!=="string" || !Value.trim() || Value.length>Limit) { throw Error("教材关键词须为不含链接的短语"); }
	// A balanced scalar absolute value is not a wiki-link separator.
	// Store the mathematical glyph so older readers can open the row too.
	const Plain=Value.includes("|")?Value.replace(/\\\|/g,"∥")
		.replace(/\|\|([^\[\]|\x60\r\n]+)\|\|/g,"∥$1∥")
		.replace(/\|([^\[\]|\x60\r\n]+)\|/g,"∣$1∣"):Value;
	if(/[\p{Cc}\p{Cf}<>|\x60]|(?:https?|file|obsidian|javascript|data):|(?:^|\s)[A-Za-z]:[\\/]|\.{2}[/\\]|\[\[|!\[|\\(?:href|url|html|include|input|write|def|require)\b/iu.test(Plain))
	{ throw Error("教材关键词须为不含链接的短语"); }
	return Plain.trim();
}

function fields(Value:Record<string,unknown>):Concept
{
	const C:Concept={};
	for(const K of ["aliases","terms"] as const)
	{
		if(Value[K]!==undefined) { C[K]=[...new Set(data_list(Value[K],6).map(T=>term(T)))]; }
	}
	if(Value.symbols!==undefined)
	{
		C.symbols=data_list(Value.symbols,6).map(Item=>{
			const S=data_record(Item,["symbol","meaning"]);
			return {symbol:term(S.symbol,24),meaning:term(S.meaning,48)};
		});
	}
	return C;
}

export function valid_concept(Value:unknown):boolean
{
	try { fields(data_record(Value,["aliases","terms","symbols"],[])); return true; }
	catch { return false; }
}

// Inert mathematical text, not Markdown links or executable expressions.
// Keep the original inequalities: 'k < 1' is not 'k ≤ 1'.
export function statement(Value:unknown):string
{
	if(typeof Value!=="string" || /<\/?[a-z][^>]*>|~~~/i.test(Value)) { throw Error("条件只能包含文字和算式"); }
	term(Value.replaceAll("<","＜").replaceAll(">","＞").replaceAll("|","∣"),160);
	return Value.trim();
}
function legacy_checks(Values:unknown,Ids:Map<string,MathNode>):LegacyCheck[]
{
	const Seen=new Set<string>();
	return data_list(Values,12).map(Value=>{
		const V=data_record(Value,["condition","status","fact","by"],["condition","status"]);
		const C=statement(V.condition);
		if(Seen.has(C) || V.status!=="met" && V.status!=="missing" && V.status!=="unknown" && V.status!=="failed")
		{ throw Error("条件重复或核对状态无效"); }
		Seen.add(C);
		const Result:LegacyCheck={condition:C,status:V.status};
		if(V.fact!==undefined) { Result.fact=statement(V.fact); }
		if(V.by!==undefined)
		{
			Result.by=identifier(V.by);
			if(!Ids.has(Result.by)) { throw Error("条件依据未指向本次回答中的条目"); }
		}
		return Result;
	});
}

export function validate_math(Value:unknown):MathSpec
{
	const V=data_record(Value,["nodes","edges"]);
	const Nodes:MathNode[]=data_list(V.nodes,16,1).map(Item=>{
		const N=data_record(Item,["id","label","page","through","owner","aliases","terms","symbols","requires"],["id","label"]);
		// A section caption is a well-formed node, not necessarily a
		// mathematical anchor. Validate its fields and all graph references
		// here. Navigation resolves only actual numbered or named items.
		const Title=section_first(term(N.label,72));
		const Formula=N.page!==undefined && /^\((\d+(?:\.\d+){0,5}[a-z]?)\)$/i.exec(Title.normalize("NFKC"));
		const Label=Formula?"式 "+Formula[1]:math_label(Title)??Title;
		const Node:MathNode={id:identifier(N.id),label:Label,...fields(N)};
		if(N.requires!==undefined)
		{
			Node.requires=data_list(N.requires,12).map(statement);
			if(new Set(Node.requires).size!==Node.requires.length) { throw Error("定理条件重复"); }
		}
		if(N.page!==undefined) { Node.page=page(N.page); }
		if(N.through!==undefined)
		{
			Node.through=page(N.through);
			if(!Node.page || Node.through<Node.page) { throw Error("跨页范围无效"); }
		}
		if(N.owner!==undefined) { Node.owner=identifier(N.owner); }
		return Node;
	});
	const ById=new Map(Nodes.map(N=>[N.id,N]));
	if(ById.size!==Nodes.length || new Set(Nodes.map(N=>N.label)).size!==Nodes.length) { throw Error("数学条目重复"); }
	for(const N of Nodes)
	{
		if(!N.owner) { continue; }
		const Owner=ById.get(N.owner);
		if(!Owner || Owner.owner || !N.label.startsWith("式 ") || Owner.label.startsWith("式 ") || !N.page ||
			!Owner.page || N.page<Owner.page || (N.through??N.page)>(Owner.through??Owner.page))
		{ throw Error("公式不在所标的数学对象范围内"); }
	}
	const Pairs=new Map<string,Set<string>>();
	const Edges:MathEdge[]=data_list(V.edges,32).map(Item=>{
		const E=data_record(Item,["from","to","kind","reason","checks"],["from","to","kind"]);
		const From=identifier(E.from),To=identifier(E.to),Key=From+":"+To;
		if(!ById.has(From) || !ById.has(To) || From===To ||
			typeof E.kind!=="string" || !Object.hasOwn(relation_kinds,E.kind)) { throw Error("数学依赖端点或类型无效"); }
		const Link:MathEdge={from:From,to:To,kind:E.kind as RelationKind};
		if(E.reason!==undefined)
		{
			Link.reason=statement(E.reason);
			if(Link.reason.length>96) { throw Error("数学依赖说明过长"); }
		}
		if(E.checks!==undefined) { Link.checks=legacy_checks(E.checks,ById); }
		// The same theorem can apply on an open interval and fail at its
		// endpoint. Repeated pairs need separate named and checked cases.
		const Scenario=Link.kind==="application" && Link.checks?.length && Link.reason ?
			Link.reason.normalize("NFKC").replace(/\s+/g,""):"";
		const Seen=Pairs.get(Key);
		if(Seen && (!Scenario || Seen.has("") || Seen.has(Scenario))) { throw Error("数学依赖重复或未区分适用情形"); }
		if(Seen) { Seen.add(Scenario); }
		else { Pairs.set(Key,new Set([Scenario])); }
		return Link;
	});
	// An individual deduction must not use itself as a premise, even through
	// intermediate steps. Cross-answer navigation remains a general graph.
	const Done=new Set<string>(),Stack=new Set<string>();
	function visit(Id:string)
	{
		if(Stack.has(Id)) { throw Error("本次推导含循环依赖"); }
		if(Done.has(Id)) { return; }
		Stack.add(Id);
		for(const E of Edges) { if(E.from===Id) { visit(E.to); } }
		Stack.delete(Id); Done.add(Id);
	}
	for(const N of Nodes) { visit(N.id); }
	return {nodes:Nodes,edges:Edges};
}
