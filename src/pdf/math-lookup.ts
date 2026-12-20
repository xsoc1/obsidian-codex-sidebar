import { heading_label, math_label, printed_heading, section_first, trailing_sections } from "../interactive/math-labels";
import type { PdfReadDocument } from "./lookup";
import type { Location } from "./textbook";
import type { Bookmark } from "./outline";
import { find_concepts } from "./concepts";

export type CitationIndex=Map<string,Set<number>>;
type Method="书签"|"本轮文字层"|"同版旧回答引用"|"教材索引"|"已核对条目";

// This action does not read another page. Return possible locations, not
// extracts, source references, or an assertion that the statement was verified.
export async function locate_math(Query:string, D:PdfReadDocument, Cache:ReadonlyMap<number,string>, Earlier:CitationIndex, Check:()=>void,
	Indexed:readonly Location[]=[],Observe?:(Rows:Bookmark[])=>void)
{
	const Name=math_label(Query), Label=Name??section_first(Query.trim());
	if(!Name && /[/:]|\.\.|\.pdf\b|[\p{Cc}<>]/iu.test(Label)) { throw Error("请用数学名称、关键词或符号，不要路径"); }
	const Found=new Map<number,Method[]>();
	const Add=(Page:number,Via:Method)=>
	{
		if(!Number.isSafeInteger(Page) || Page<1 || Page>D.Pages) { return; }
		const ViaList=Found.get(Page)??[];
		if(!ViaList.includes(Via)) { ViaList.push(Via); }
		Found.set(Page,ViaList);
	};
	const Printed=printed_heading(Label);
	const Matches=(Title:string)=>{
		if(Name) { return heading_label(Title)===Name; }
		if(Label.length<2) { return false; }
		if(Printed && Title.includes("§") && [...trailing_sections(Title)].some(M=>M.Label.toLowerCase()===Label.toLowerCase())) { return true; }
		const At=Title.toLowerCase().indexOf(Label.toLowerCase());
		return At!==-1 && (!Printed || !/[a-z0-9]/i.test(Title[At+Label.length]??""));
	};
	const Hits=find_concepts(Indexed,Query);
	for(const {Item} of Hits) { Add(Item.Page,Item.Via==="user" || Item.Checked?"已核对条目":"教材索引"); }
	let Status="无书签",More=false;
	if(D.outline)
	{
		try
		{
			const Directory=await D.outline("",0,Check,Matches);
			Observe?.(Directory.outline.filter(Row=>Matches(Row.title)));
			Status=Directory.has_bookmarks?"已查":"无书签";
			More=Directory.next_offset!==undefined;
			for(const Row of Directory.outline) { if(Row.page && Matches(Row.title)) { Add(Row.page,"书签"); } }
		}
		catch { Check(); Status="书签不可用"; }
	}
	Check();
	for(const [Page,Text] of Cache)
	{
		if(Text && Text.split("\n").some(Matches)) { Add(Page,"本轮文字层"); }
	}
	for(const Page of Earlier.get(Label)??[]) { Add(Page,"同版旧回答引用"); }
	const locations=Array.from(Found,([page,via])=>({page,via})).slice(0,12);
	const Related=Hits.filter(H=>H.Match!==H.Item.Label || H.Related).slice(0,12).map(H=>({
		label:H.Item.Label,page:H.Item.Page,matched:H.Match,...(H.Related?{related_by:H.Related}:{})}));
	return {label:Label,locations,...(Related.length?{concepts:Related}:{}),bookmarks:Status,more:More||Found.size>locations.length,
		next_if_needed:locations.length ? "仅作导航。按章节区分重号，另用 read 或 image 核对原文后再引用。" :
			"没有现成的定位线索。可用 outline 找章、search 搜文字，或查看扫描版卷首目录。"};
}
