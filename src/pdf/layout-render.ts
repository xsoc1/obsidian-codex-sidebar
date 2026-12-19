import { page_layout, type PageLayout, type TextFragment } from "./object-layout";
import type { PdfViewPosition } from "./reading-spot";

// Same UTF-16 offsets as the returned PDF text, even with CJK, surrogate
// pairs or two columns in content-stream order. No inferred glyph content.
export function positioned_text(Items:readonly any[],Viewport?:any,View?:PdfViewPosition)
{
	let Raw="",Distance=Infinity,Anchor:number|undefined;
	const Point=View && (View.Point ?? {X:(View.Left+View.Right)/2,Y:(View.Top+View.Bottom)/2});
	for(const Item of Items)
	{
		if(typeof Item.str!=="string") { continue; }
		if(Point && View && Viewport?.convertToViewportPoint && Array.isArray(Item.transform) && Item.str.trim())
		{
			const [X,Y]=Viewport.convertToViewportPoint(Item.transform[4],Item.transform[5]);
			const Left=X/Viewport.width,Right=(X+Item.width)/Viewport.width,Mid=(Y-Item.height*.33)/Viewport.height;
			if(Right>=View.Left && Left<=View.Right && Mid>=View.Top && Mid<=View.Bottom)
			{
				const D=Math.hypot(Math.max(0,Left-Point.X,Point.X-Right),Mid-Point.Y);
				if(D<Distance) { Distance=D; Anchor=Raw.length; }
			}
		}
		Raw+=Item.str+(Item.hasEOL?"\n":" ");
	}
	const Text=Raw.trim();
	return {Text,Offset:Anchor!==undefined && Distance<.08 ? Math.max(0,Anchor-(Raw.length-Raw.trimStart().length)) : undefined};
}

// Each PDF.js document already belongs to one file version. Retain at most
// four small geometry maps per open document; never retain the raster.
const Layouts=new WeakMap<object,Map<string,PageLayout>>();

export async function page_geometry(Doc:any,N:number,Rotation:number,Signal:AbortSignal,Check:()=>void):Promise<PageLayout|undefined>
{
	Check();
	const Cache=Layouts.get(Doc)??new Map<string,PageLayout>();
	const Key=N+":"+Rotation, Cached=Cache.get(Key);
	if(Cached) { return Cached; }
	const Page=await Doc.getPage(N);
	Check();
	const Base=Page.getViewport({scale:1,rotation:Rotation});
	const Scale=960/Math.max(Base.width,Base.height);
	if(!Number.isFinite(Scale) || Scale<=0) { return; }
	const Viewport=Page.getViewport({scale:Scale,rotation:Rotation});
	const Canvas=document.createElement("canvas");
	Canvas.width=Math.ceil(Viewport.width); Canvas.height=Math.ceil(Viewport.height);
	try
	{
		const Context=Canvas.getContext("2d",{willReadFrequently:true});
		if(!Context?.getImageData) { return; }
		const Render=Page.render({canvasContext:Context,viewport:Viewport,background:"white",intent:"print"});
		const Cancel=()=>Render.cancel();
		const Timer=setTimeout(Cancel,10000);
		Signal.addEventListener("abort",Cancel,{once:true});
		try { await Render.promise; }
		finally { clearTimeout(Timer);Signal.removeEventListener("abort",Cancel); }
		Check();
		const Parts:TextFragment[]=[];
		// The text layer is optional; it disambiguates declarations and tags.
		const Text=await Page.getTextContent().catch(()=>null);
		Check();
		for(const T of Text?.items??[])
		{
			if(!T.str?.trim() || !Array.isArray(T.transform) || !Viewport.convertToViewportPoint) { continue; }
			const [x,y]=Viewport.convertToViewportPoint(T.transform[4],T.transform[5]);
			Parts.push({x:x+T.width*Scale/2,y:y-T.height*Scale*.33,text:T.str});
			if(Parts.length>=5000) { break; }
		}
		const Layout=page_layout(Context.getImageData(0,0,Canvas.width,Canvas.height),Parts);
		if(Cache.size>=4) { Cache.delete(Cache.keys().next().value!); }
		Cache.set(Key,Layout);Layouts.set(Doc,Cache);
		return Layout;
	}
	finally { Canvas.width=Canvas.height=0; Page.cleanup?.(); }
}
