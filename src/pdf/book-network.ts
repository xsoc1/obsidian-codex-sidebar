import { safe_source_path } from "../safe-source-path";
import { location_id, type BookData, type BookIdentity, type Location } from "./textbook";

// No file contents, model fields or book-to-book permissions. This record
// lives in controls under [scope] while per-book keys are [scope,path].
export const connections={
	concept:"同一概念",notation:"不同记号",equivalent:"等价表述",contrast:"条件不同",basis:"前者是后者的依据"
} as const;
export type ConnectionKind=keyof typeof connections;
export type Volume=BookIdentity & {Generation:number};
export interface Notation { symbol:string; meaning:string; from?:string; }
export type NamedItem=Location & {Volume:Volume; Notations?:Notation[]};
export interface Endpoint { Path:string; Version:string; Item:string; Symbol?:string; }
export interface BookEdge { Left:Endpoint; Right:Endpoint; Kind:ConnectionKind; }
export interface Network { schemaVersion:1; Edges:BookEdge[]; }
export interface Directory { Books:BookIdentity[]; Legacy:string[]; Edges:BookEdge[]; }

export function endpoint(Item:NamedItem,Symbol?:string):Endpoint
{
	const {Path,Version}=Item.Volume;
	return {Path,Version,Item:location_id(Item),...(Symbol?{Symbol}:{})};
}
export function address(E:Endpoint):string { return JSON.stringify([E.Path,E.Version,E.Item]); }
export function pair(E:BookEdge):string { return JSON.stringify([address(E.Left),address(E.Right)].sort()); }
export function valid_version(V:string):boolean { return typeof V==="string" && /^[a-f0-9]{64}$/.test(V); }
function valid_endpoint(E:Endpoint):boolean
{
	return !!E && valid_version(E.Version) && safe_source_path(E.Path).toLowerCase().endsWith(".pdf") &&
		typeof E.Item==="string" && E.Item.length<=78 && /^.+@[1-9]\d{0,4}$/.test(E.Item) &&
		(E.Symbol===undefined || typeof E.Symbol==="string" && !!E.Symbol && E.Symbol.length<=24);
}
export function network(Value:Network|undefined):Network
{
	if(Value===undefined) { return {schemaVersion:1,Edges:[]}; }
	if(Value?.schemaVersion!==1 || !Array.isArray(Value.Edges) || Value.Edges.length>5000 ||
		Value.Edges.some(E=>!E || !Object.hasOwn(connections,E.Kind) || !valid_endpoint(E.Left) || !valid_endpoint(E.Right) ||
			E.Left.Path===E.Right.Path || (E.Kind==="notation"? !E.Left.Symbol||!E.Right.Symbol:E.Left.Symbol||E.Right.Symbol)))
	{ throw Error("跨书关联记录异常，未覆盖原数据"); }
	return Value;
}

// An author can define the notation on the statement or on a numbered
// formula belonging to it. Keep the provenance and do not edit either entry.
export function notation_table(Items:Location[])
{
	const Names=new Map<string,Notation[]>();
	const ById=new Map(Items.map(L=>[location_id(L),L]));
	const add=(Key:string,S:Notation)=>{
		const Options=Names.get(Key)??[];
		if(!Options.some(T=>T.symbol===S.symbol)) { Options.push(S); }
		Names.set(Key,Options);
	};
	for(const I of Items)
	{
		for(const S of I.Concept?.symbols??[]) { add(location_id(I),S); }
	}
	for(const I of Items)
	{
		if(!I.Label.startsWith("式 ") || !I.Owner) { continue; }
		const Parent=ById.get(I.Owner);
		if(!Parent || Parent.Curated || I.Page<Parent.Page || I.Page>(Parent.Through??Parent.Page)) { continue; }
		for(const S of I.Concept?.symbols??[]) { add(I.Owner,{...S,from:I.Label}); }
	}
	return Names;
}

export function verify_item(Source:NamedItem,Actual:BookData,Symbol?:string)
{
	const Item=Actual.Locations.find(L=>location_id(L)===location_id(Source));
	const Selected=Symbol && Source.Notations?.find(S=>S.symbol===Symbol);
	const Current=Symbol && notation_table(Actual.Locations).get(location_id(Source))?.find(S=>S.symbol===Symbol);
	if(!Item || Item.Through!==Source.Through || JSON.stringify(Item.Concept)!==JSON.stringify(Source.Concept) ||
		JSON.stringify(Item.Criteria)!==JSON.stringify(Source.Criteria) ||
		Symbol && (!Current || !Selected || Current.meaning!==Selected.meaning || Current.from!==Selected.from))
	{ throw Error("条目或记号已变化，请刷新后重新对照"); }
}

export function neighbours_in(Network:readonly BookEdge[],Item:NamedItem)
{
	const Key=address(endpoint(Item));
	return Network.flatMap(Edge=>{
		if(address(Edge.Left)===Key) { return [{Edge,Other:Edge.Right,Forward:true}]; }
		if(address(Edge.Right)===Key) { return [{Edge,Other:Edge.Left,Forward:false}]; }
		return [];
	});
}
