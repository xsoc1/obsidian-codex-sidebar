import { safe_source_path } from "../safe-source-path";
import { location_id, type BookData, type BookIdentity, type Location } from "./textbook";

// No file contents, model fields or book-to-book permissions. This record
// lives in controls under [scope] while per-book keys are [scope,path].
export const connections={
	concept:"同一概念",notation:"不同记号",equivalent:"等价表述",contrast:"条件不同",basis:"前者是后者的依据"
} as const;
export type ConnectionKind=keyof typeof connections;
export type Volume=BookIdentity & {Generation:number};
export type NamedItem=Location & {Volume:Volume};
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

export function verify_item(Source:NamedItem,Actual:BookData,Symbol?:string)
{
	const Item=Actual.Locations.find(L=>location_id(L)===location_id(Source));
	if(!Item || Item.Through!==Source.Through || JSON.stringify(Item.Concept)!==JSON.stringify(Source.Concept) ||
		Symbol && !Item.Concept?.symbols?.some(S=>S.symbol===Symbol))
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
