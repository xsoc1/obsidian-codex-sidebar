import { heading_label, math_label, printed_heading } from "../interactive/math-labels";
import type { DependencyGraph } from "../interactive/dependencies";
import type { Bookmark } from "./outline";
import { relation_kinds, valid_concept, type Concept, type RelationKind } from "../interactive/math-protocol";
import { valid_criteria, type Criteria } from "../math/comparison";
import { valid_phrases } from "./recall";
import { chapter_hint, find_concepts, join_concept, title_concept } from "./concepts";

export interface Location
{
	Label:string; Page:number; Via:"bookmark"|"text"|"answer"|"user"; Checked?:boolean;
	Concept?:Concept; Curated?:boolean; Through?:number; Owner?:string;
	Criteria?:Criteria;
	// Explicitly edited in the local index only. Not part of a model concept.
	Phrases?:string[];
}
export interface Link { From:string; To:string; Confirmed?:boolean; Kind?:RelationKind; }
export interface Chapter { Title:string; Page:number; Depth:number; }
export interface Printed { Actual:number; Number:number; }
export interface BookIdentity { Scope:string; Path:string; Version:string; Pages:number; Stamp?:string; }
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
		!Data.Locations.every(L=>L && typeof L.Label==="string" && L.Label.length<=72 && (math_label(L.Label)===L.Label || printed_heading(L.Label)) &&
			page(L.Page) && ["bookmark","text","answer","user"].includes(L.Via) && (L.Checked===undefined || typeof L.Checked==="boolean") &&
			(L.Curated===undefined || typeof L.Curated==="boolean") && (L.Concept===undefined || valid_concept(L.Concept)) &&
			(L.Criteria===undefined || valid_criteria(L.Criteria)) &&
			(L.Phrases===undefined || valid_phrases(L.Phrases)) &&
			(L.Through===undefined || page(L.Through) && L.Through>L.Page) &&
			(L.Owner===undefined || typeof L.Owner==="string" && L.Owner.length<=78)) ||
		!Array.isArray(Data.Chapters) || Data.Chapters.length>3000 ||
		!Data.Chapters.every(C=>C && page(C.Page) && typeof C.Title==="string" && C.Title.length<=120 && Number.isSafeInteger(C.Depth)&&C.Depth>=0) ||
		!Array.isArray(Data.PageLabels) || Data.PageLabels.length>B.Pages || !Data.PageLabels.every(printed) ||
		!Array.isArray(Data.Calibrations) || Data.Calibrations.length>B.Pages || !Data.Calibrations.every(printed)) { return false; }
	const Ids=new Set(Data.Locations.map(location_id));
	return Ids.size===Data.Locations.length && Array.isArray(Data.Links) && Data.Links.length<=8000 &&
		Data.Links.every(E=>E && Ids.has(E.From) && Ids.has(E.To) && E.From!==E.To &&
			(E.Kind===undefined || typeof E.Kind==="string" && Object.hasOwn(relation_kinds,E.Kind)) &&
			(E.Confirmed===undefined || typeof E.Confirmed==="boolean"));
}

// Import anchors only. In particular, an answer's assumptions and checks
// are not reader-confirmed comparison criteria.
export function from_graph(Graph:DependencyGraph,Book:BookIdentity):BookDelta
{
	const Locations:Location[]=[], Ids=new Map<string,string>(), Links:Link[]=[];
	for(const {Ref,Label,Span,Concept} of Graph.Links.values())
	{
		if(Ref.Kind!=="pdf" || !Ref.Page || Ref.Version!==Book.Version || (Ref.CurrentPath??Ref.Path)!==Book.Path ||
			!Ref.PathExact || Ref.Purpose!=="read" || Ref.VersionKind!=="pdf-bytes") { continue; }
		const L:Location={Label,Page:Ref.Page,Via:"answer"};
		if(Span?.length && Span.every((R,I)=>R.Page===L.Page+I && R.Version===Book.Version && R.Path===Ref.Path)) { L.Through=Span.at(-1)!.Page; }
		if(Concept) { L.Concept=Concept; }
		Locations.push(L);Ids.set(Label,location_id(L));
	}
	for(const L of Locations)
	{
		const Parent=Graph.Links.get(L.Label)?.Owner;
		if(Parent && Ids.has(Parent)) { L.Owner=Ids.get(Parent); }
	}
	for(const Edge of Graph.Edges)
	{
		const From=Ids.get(Edge.From),To=Ids.get(Edge.To);
		if(From && To) { Links.push({From,To,...(Edge.Kind?{Kind:Edge.Kind}:{})}); }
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
		if(Label) { Locations.push({Label,Page:B.page,Via:"bookmark",Concept:title_concept(Title,Label)}); }
	}
	return {Chapters,Locations};
}

// 3.5 stored the complete bookmark title separately from its numbered
// anchor. Reuse it on read, without a schema bump or opening any PDF page.
export function restore_titles(Data:BookData)
{
	if(!Data.Chapters.length) { return; }
	const Missing=new Map(Data.Locations.filter(L=>!L.Curated && !L.Concept).map(L=>[location_id(L),L]));
	if(!Missing.size) { return; }
	for(const C of Data.Chapters)
	{
		const Label=heading_label(C.Title),L=Label && Missing.get(Label+"@"+C.Page);
		if(!L) { continue; }
		const Concept=title_concept(C.Title,L.Label);
		if(Concept) { L.Concept=Concept;Missing.delete(location_id(L)); }
	}
}

export function merge_book(Data:BookData,Delta:BookDelta):void
{
	const Loc=new Map(Data.Locations.map(L=>[location_id(L),L]));
	const rank={bookmark:0,answer:1,text:2,user:3};
	for(const L of Delta.Locations??[])
	{
		const Id=location_id(L), Old=Loc.get(Id);
		const Next:Location=Old??{Label:L.Label,Page:L.Page,Via:L.Via};
		if(rank[Next.Via]<rank[L.Via]) { Next.Via=L.Via; }
		if(!Next.Curated && L.Concept) { Next.Concept=join_concept(Next.Concept,L.Concept); }
		if(L.Through && (!Next.Through || Next.Through<L.Through)) { Next.Through=L.Through; }
		if(L.Owner && !Next.Owner) { Next.Owner=L.Owner; }
		Loc.set(Id,Next);
	}
	const Links=new Map(Data.Links.map(E=>[E.From+":"+E.To,E]));
	for(const E of Delta.Links??[])
	{
		const Key=E.From+":"+E.To;
		if(!Links.has(Key) && Loc.has(E.From) && Loc.has(E.To))
		{ Links.set(Key,{From:E.From,To:E.To,...(E.Kind?{Kind:E.Kind}:{})}); }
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
	const Hits=Query ? find_concepts(Data.Locations,Query) :
		Data.Locations.filter(L=>L.Page<=Page && (L.Through??L.Page)>=Page).map(Item=>({Item,Match:Item.Label,Related:undefined}));
	const Related=new Set(Hits.map(H=>location_id(H.Item))),ById=new Map(Data.Locations.map(L=>[location_id(L),L]));
	const Edges=Data.Links.filter(E=>E.Confirmed && (Related.has(E.From)||Related.has(E.To))).slice(0,12);
	const Compact=(L:Location)=>({name:L.Label,page:L.Page,via:L.Checked?"checked":L.Via});
	return {printed:Cal?.Number??Label?.Number,number_source:Cal?"手动核对":Label?"PDF 页标签":undefined,
		entries:Hits.slice(0,12).map(({Item:L,Match,Related})=>({...Compact(L),through:L.Through,chapter_hint:Query?chapter_hint(Data.Chapters,L.Page):undefined,
			...(Related?{related_by:Related}:{}),
			...(L.Owner && ById.has(L.Owner)?{owner:Compact(ById.get(L.Owner)!)}:{}),
			...(Match!==L.Label?{matched:Match}:{}),aliases:L.Concept?.aliases?.slice(0,2),terms:L.Concept?.terms?.slice(0,3),
			symbols:L.Concept?.symbols?.slice(0,2),...(L.Curated?{user_keywords:true}:{})})),
		confirmed:Edges.map(E=>({basis:Compact(ById.get(E.From)!),use:Compact(ById.get(E.To)!),...(E.Kind?{kind:E.Kind}:{})}))};
}
