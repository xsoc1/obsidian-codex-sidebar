import { heading_label, math_label } from "../interactive/math-labels";
import type { DependencyGraph } from "../interactive/dependencies";
import type { Bookmark } from "./outline";

export interface Location { Label:string; Page:number; Via:"bookmark"|"text"|"answer"|"user"; Checked?:boolean; }
export interface Link { From:string; To:string; Confirmed?:boolean; }
export interface Chapter { Title:string; Page:number; Depth:number; }
export interface Printed { Actual:number; Number:number; }
export interface BookIdentity { Scope:string; Path:string; Version:string; Pages:number; }
export interface BookData
{
	schemaVersion:1;
	Version:string;
	Pages:number;
	Locations:Location[];
	Links:Link[];
	Chapters:Chapter[];
	PageLabels:Printed[];
	Calibrations:Printed[];
}
export interface BookSnapshot extends BookIdentity { Data:BookData; Generation:number; Paused:boolean; }
export type BookDelta=Partial<Pick<BookData,"Locations"|"Chapters"|"Links"|"PageLabels">>;
export const location_id=(L:Pick<Location,"Label"|"Page">)=>L.Label+"@"+L.Page;
export function empty_book(B:BookIdentity):BookData
{
	return {schemaVersion:1,Version:B.Version,Pages:B.Pages,Locations:[],Links:[],Chapters:[],PageLabels:[],Calibrations:[]};
}
export function valid_book(B:BookIdentity,Data:BookData):boolean
{
	const page=(P:number)=>Number.isSafeInteger(P)&&P>=1&&P<=B.Pages;
	const printed=(L:Printed)=>!!L&&page(L.Actual)&&Number.isSafeInteger(L.Number)&&L.Number>0&&L.Number<=1000000;
	if(!Data || Data.schemaVersion!==1 || Data.Version!==B.Version || Data.Pages!==B.Pages ||
		!Array.isArray(Data.Locations) || Data.Locations.length>5000 ||
		!Data.Locations.every(L=>L && typeof L.Label==="string" && L.Label.length<=72 && math_label(L.Label)===L.Label &&
			page(L.Page) && ["bookmark","text","answer","user"].includes(L.Via) && (L.Checked===undefined || typeof L.Checked==="boolean")) ||
		!Array.isArray(Data.Chapters) || Data.Chapters.length>3000 ||
		!Data.Chapters.every(C=>C && page(C.Page) && typeof C.Title==="string" && C.Title.length<=120 && Number.isSafeInteger(C.Depth)&&C.Depth>=0) ||
		!Array.isArray(Data.PageLabels) || Data.PageLabels.length>B.Pages || !Data.PageLabels.every(printed) ||
		!Array.isArray(Data.Calibrations) || Data.Calibrations.length>B.Pages || !Data.Calibrations.every(printed)) { return false; }
	const Ids=new Set(Data.Locations.map(location_id));
	return Ids.size===Data.Locations.length && Array.isArray(Data.Links) && Data.Links.length<=8000 &&
		Data.Links.every(E=>E && Ids.has(E.From) && Ids.has(E.To) && E.From!==E.To &&
			(E.Confirmed===undefined || typeof E.Confirmed==="boolean"));
}

// This is a navigation index. Neither replies, quotes, rendered images nor
// mathematical claims belong in it. An edge needs two observed anchors.
export function from_graph(Graph:DependencyGraph,Book:BookIdentity):BookDelta
{
	const Locations:Location[]=[], Ids=new Map<string,string>(), Links:Link[]=[];
	for(const {Ref,Label} of Graph.Links.values())
	{
		if(Ref.Kind!=="pdf" || !Ref.Page || Ref.Version!==Book.Version || (Ref.CurrentPath??Ref.Path)!==Book.Path ||
			!Ref.PathExact || Ref.Purpose!=="read" || Ref.VersionKind!=="pdf-bytes") { continue; }
		const L:Location={Label,Page:Ref.Page,Via:"answer"};
		Locations.push(L);Ids.set(Label,location_id(L));
	}
	for(const Edge of Graph.Edges)
	{
		const From=Ids.get(Edge.From),To=Ids.get(Edge.To);
		if(From && To) { Links.push({From,To}); }
	}
	return {Locations,Links};
}

export function from_outline(Items:Bookmark[]):BookDelta
{
	const Chapters:Chapter[]=[], Locations:Location[]=[];
	for(const B of Items)
	{
		if(!B.page) { continue; }
		const Title=B.title.trim().slice(0,120);
		if(!Title) { continue; }
		Chapters.push({Title,Page:B.page,Depth:B.depth});
		const Label=heading_label(Title);
		if(Label) { Locations.push({Label,Page:B.page,Via:"bookmark"}); }
	}
	return {Chapters,Locations};
}

export function merge_book(Data:BookData,Delta:BookDelta):void
{
	const Loc=new Map(Data.Locations.map(L=>[location_id(L),L]));
	const rank={bookmark:0,answer:1,text:2,user:3};
	for(const L of Delta.Locations??[])
	{
		const Id=location_id(L), Old=Loc.get(Id);
		if(!Old || rank[Old.Via]<rank[L.Via])
		{
			Loc.set(Id,{Label:L.Label,Page:L.Page,Via:L.Via,...(Old?.Checked?{Checked:true}:{})});
		}
	}
	const Links=new Map(Data.Links.map(E=>[E.From+":"+E.To,E]));
	for(const E of Delta.Links??[])
	{
		const Key=E.From+":"+E.To;
		if(!Links.has(Key) && Loc.has(E.From) && Loc.has(E.To)) { Links.set(Key,{From:E.From,To:E.To}); }
	}
	const Chapters=new Map(Data.Chapters.map(C=>[C.Page+":"+C.Title,C]));
	for(const C of Delta.Chapters??[]) { Chapters.set(C.Page+":"+C.Title,{Title:C.Title,Page:C.Page,Depth:C.Depth}); }
	Data.Locations=[...Loc.values()];
	Data.Links=[...Links.values()];
	Data.Chapters=[...Chapters.values()].sort((A,B)=>A.Page-B.Page);
	if(Delta.PageLabels?.length) { Data.PageLabels=Delta.PageLabels.map(({Actual,Number})=>({Actual,Number})); }
}

export function calibrate(Data:BookData,Actual:number,Printed:number|null)
{
	if(!Number.isSafeInteger(Actual)||Actual<1||Actual>Data.Pages ||
		Printed!==null && (!Number.isSafeInteger(Printed)||Printed<1||Printed>1000000)) { throw Error("请输入有效的正整数页码"); }
	Data.Calibrations=Data.Calibrations.filter(L=>L.Actual!==Actual);
	if(Printed!==null) { Data.Calibrations.push({Actual,Number:Printed}); }
}

// Keep exact observations separate from the offset estimate. Different
// sections can restart their printed numbering.
export function printed_locations(Data:BookData,Printed:number)
{
	const Manual=Data.Calibrations.filter(P=>P.Number===Printed).map(P=>P.Actual);
	const Embedded=Data.PageLabels.filter(P=>P.Number===Printed && !Data.Calibrations.some(C=>C.Actual===P.Actual)).map(P=>P.Actual);
	if(Manual.length || Embedded.length) { return [...Manual.map(page=>({page,via:"手动核对"})),...Embedded.map(page=>({page,via:"PDF 页标签"}))]; }
	const Candidates=new Set(Data.Calibrations.map(P=>P.Actual+Printed-P.Number));
	return [...Candidates].filter(P=>P>0 && P<=Data.Pages && !Data.Calibrations.some(C=>C.Actual===P) &&
		!Data.PageLabels.some(C=>C.Actual===P)).map(page=>({page,via:"按偏移估算，须查看原页"}));
}

export function book_hints(Data:BookData,Page:number,Query?:string)
{
	const Cal=Data.Calibrations.find(P=>P.Actual===Page),Label=Data.PageLabels.find(P=>P.Actual===Page);
	const Exact=Query && math_label(Query);
	const Matches=Data.Locations.filter(L=>Exact ? L.Label===Exact : Query ? L.Label.includes(Query) : L.Page===Page);
	const Related=new Set(Matches.map(location_id)),ById=new Map(Data.Locations.map(L=>[location_id(L),L]));
	const Edges=Data.Links.filter(E=>E.Confirmed && (Related.has(E.From)||Related.has(E.To))).slice(0,12);
	const Compact=(L:Location)=>({name:L.Label,page:L.Page,via:L.Checked?"checked":L.Via});
	return {printed:Cal?.Number??Label?.Number,number_source:Cal?"手动核对":Label?"PDF 页标签":undefined,
		entries:Matches.slice(0,12).map(Compact),
		confirmed:Edges.map(E=>({basis:Compact(ById.get(E.From)!),use:Compact(ById.get(E.To)!)}))};
}
