import { math_label } from "./math-labels";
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
}
export interface MathEdge { from:string; to:string; kind:RelationKind; reason?:string; }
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
	if(typeof Value!=="string" || !Value.trim() || Value.length>Limit ||
		/[\p{Cc}\p{Cf}<>|\x60]|(?:https?|file|obsidian|javascript|data):|(?:^|\s)[A-Za-z]:[\\/]|\.{2}[/\\]|\[\[|!\[|\\(?:href|url|html|include|input|write|def|require)\b/iu.test(Value))
	{ throw Error("教材关键词须为不含链接的短语"); }
	return Value.trim();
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

export function validate_math(Value:unknown):MathSpec
{
	const V=data_record(Value,["nodes","edges"]);
	const Nodes:MathNode[]=data_list(V.nodes,16,1).map(Item=>{
		const N=data_record(Item,["id","label","page","through","owner","aliases","terms","symbols"],["id","label"]);
		// A section caption is a well-formed node, not necessarily a
		// mathematical anchor. Validate its fields and all graph references
		// here. Navigation resolves only actual numbered or named items.
		const Title=term(N.label,72),Label=math_label(Title)??Title;
		const Node:MathNode={id:identifier(N.id),label:Label,...fields(N)};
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
	const Pairs=new Set<string>();
	const Edges:MathEdge[]=data_list(V.edges,32).map(Item=>{
		const E=data_record(Item,["from","to","kind","reason"],["from","to","kind"]);
		const From=identifier(E.from),To=identifier(E.to),Key=From+":"+To;
		if(!ById.has(From) || !ById.has(To) || From===To || Pairs.has(Key) ||
			typeof E.kind!=="string" || !Object.hasOwn(relation_kinds,E.kind)) { throw Error("数学依赖端点或类型无效"); }
		Pairs.add(Key);
		const Link:MathEdge={from:From,to:To,kind:E.kind as RelationKind};
		if(E.reason!==undefined) { Link.reason=term(E.reason,96); }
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
