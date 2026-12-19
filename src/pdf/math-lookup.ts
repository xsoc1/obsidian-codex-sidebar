import { heading_label, math_label } from "../interactive/math-labels";
import type { PdfReadDocument } from "./lookup";
import type { Location } from "./textbook";
import type { Bookmark } from "./outline";

export type CitationIndex=Map<string,Set<number>>;
type Method="书签"|"本轮文字层"|"同版旧回答引用"|"教材索引"|"已核对条目";

// This action does not read another page. Return possible locations, not
// extracts, source references, or an assertion that the statement was verified.
export async function locate_math(Query:string, D:PdfReadDocument, Cache:ReadonlyMap<number,string>, Earlier:CitationIndex, Check:()=>void,
	Indexed:readonly Location[]=[],Observe?:(Rows:Bookmark[])=>void)
{
	const Label=math_label(Query);
	if(!Label) { throw Error("请用定理 2.4、定义 1.2、式 (4.16) 或开映射定理这类名称。原文短语请用 search"); }
	const Found=new Map<number,Method[]>();
	const Add=(Page:number,Via:Method)=>
	{
		if(!Number.isSafeInteger(Page) || Page<1 || Page>D.Pages) { return; }
		const ViaList=Found.get(Page)??[];
		if(!ViaList.includes(Via)) { ViaList.push(Via); }
		Found.set(Page,ViaList);
	};
	const Matches=(Title:string)=>heading_label(Title)===Label;
	for(const Item of Indexed) { if(Item.Label===Label) { Add(Item.Page,Item.Via==="user" || Item.Checked?"已核对条目":"教材索引"); } }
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
	return {label:Label,locations,bookmarks:Status,more:More||Found.size>locations.length,
		next_if_needed:locations.length ? "仅作导航。按章节区分重号，另用 read 或 image 核对原文后再引用。" :
			"没有现成的定位线索。可用 outline 找章、search 搜文字，或查看扫描版卷首目录。"};
}
