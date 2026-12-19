// Bookmarks are navigation hints, never proof that the corresponding page was
// read. Resolve only destinations in this PDF; do not forward PDF actions/URLs.
interface OutlineNode
{
	title?: unknown;
	dest?: unknown;
	items?: OutlineNode[];
	url?: unknown;
	unsafeUrl?: unknown;
	action?: unknown;
	attachment?: unknown;
}
interface PdfDocument
{
	numPages: number;
	getOutline?(): Promise<OutlineNode[] | null>;
	getDestination(Name: string): Promise<unknown>;
	getPageIndex(Ref: object): Promise<number>;
}
export interface Bookmark { title:string; page:number|null; depth:number }
export type OutlineReader = (Query:string, Offset:number, Check:()=>void, Match?:(Title:string)=>boolean)=>Promise<{
	outline:Bookmark[]; has_bookmarks:boolean; next_offset?:number;
}>;

async function destination(Doc:PdfDocument, Dest:unknown, Check:()=>void):Promise<number|null>
{
	// A broken bookmark should not hide the other chapters. Keep check()
	// outside the PDF.js error handlers: stale data must abort the whole call.
	if(typeof Dest==="string")
	{
		Dest=await Doc.getDestination(Dest).catch(()=>null);
		Check();
	}
	if(!Array.isArray(Dest)) { return null; }
	let [Index]=Dest;
	if(Index && typeof Index==="object" && Number.isSafeInteger(Index.num) && Number.isSafeInteger(Index.gen))
	{
		Index=await Doc.getPageIndex(Index).catch(()=>null);
		Check();
	}
	return Number.isSafeInteger(Index) && Index>=0 && Index<Doc.numPages ? Index+1 : null;
}

function* headings(Roots:OutlineNode[])
{
	const Stack=[{Nodes:Roots,At:0}], Seen=new Set<OutlineNode>();
	while(Stack.length)
	{
		const Top=Stack[Stack.length-1];
		if(Top.At===Top.Nodes.length) { Stack.pop(); continue; }
		const Node=Top.Nodes[Top.At++];
		if(!Node || Seen.has(Node)) { continue; }
		Seen.add(Node);
		if(typeof Node.title==="string" && !Node.url && !Node.unsafeUrl && !Node.action && !Node.attachment)
		{
			const Title=Node.title.replace(/\s+/g," ").trim().slice(0,120);
			if(Title) { yield {Title,Dest:Node.dest,Depth:Stack.length-1}; }
		}
		if(Array.isArray(Node.items) && Node.items.length) { Stack.push({Nodes:Node.items,At:0}); }
	}
}

const normalized=(S:string)=>S.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
export function pdf_outline(Doc:PdfDocument):OutlineReader
{
	let Roots:OutlineNode[]|undefined;
	return async (Query,Offset,Check,Match)=>
	{
		Check();
		try { Roots ??= await Doc.getOutline?.() ?? []; }
		catch { Check(); throw Error("无法读取 PDF 书签，可按需查看卷首目录并核对印刷页码偏移"); }
		Check();
		const Key=normalized(Query), outline:Bookmark[]=[];
		let Matching=0, has_bookmarks=false;
		for(const {Title,Dest,Depth} of headings(Roots))
		{
			has_bookmarks=true;
			if(Match ? !Match(Title) : Key && !normalized(Title).includes(Key)) { continue; }
			if(Matching++<Offset) { continue; }
			if(outline.length===24) { return {outline,has_bookmarks,next_offset:Offset+outline.length}; }
			outline.push({title:Title,page:await destination(Doc,Dest,Check),depth:Depth});
		}
		if(Offset && !outline.length) { throw Error("超出目录范围，请按上次返回的 next_offset 继续"); }
		return {outline,has_bookmarks};
	};
}
