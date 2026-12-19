import type { FileView } from "obsidian";
import { pdf_viewer_child } from "./native-view";
import type { PdfRegionInput } from "./types";

type Point = { X:number; Y:number };
export interface PdfViewPosition
{
	Left:number; Top:number; Right:number; Bottom:number;
	Rotation:number;
	Point?:Point;
}

export function pdf_view_position(Value:PdfViewPosition|undefined):PdfViewPosition|undefined
{
	if(!Value) { return; }
	const {Left,Top,Right,Bottom,Rotation,Point}=Value;
	if(![Left,Top,Right,Bottom].every(Number.isFinite) || Left<0 || Top<0 || Right>1 || Bottom>1 ||
		Left>=Right || Top>=Bottom || ![0,90,180,270].includes(Rotation)) { return; }
	const View:PdfViewPosition={Left,Top,Right,Bottom,Rotation};
	if(Point && Number.isFinite(Point.X) && Number.isFinite(Point.Y) &&
		Point.X>=Left && Point.X<=Right && Point.Y>=Top && Point.Y<=Bottom)
	{
		View.Point={X:Point.X,Y:Point.Y};
	}
	return View;
}

type Rect = Pick<DOMRect,"left"|"top"|"right"|"bottom">;
const rounded=(N:number)=>Math.round(N*10000)/10000;
export function visible_part(Page:Rect, Scroller:Rect, Rotation:number, Tap?:Point):PdfViewPosition|undefined
{
	const Width=Page.right-Page.left, Height=Page.bottom-Page.top;
	if(!(Width>0 && Height>0)) { return; }
	const x=(V:number)=>rounded((V-Page.left)/Width), y=(V:number)=>rounded((V-Page.top)/Height);
	return pdf_view_position({
		Left:Math.max(0,x(Scroller.left)),Right:Math.min(1,x(Scroller.right)),
		Top:Math.max(0,y(Scroller.top)),Bottom:Math.min(1,y(Scroller.bottom)),Rotation,
		...(Tap ? {Point:{X:x(Tap.X),Y:y(Tap.Y)}} : {})
	});
}

// Only the host determines the crop. A click leaves room on both sides of an
// equation; the inferred middle of the viewport is never treated as a click.
export function focus_region(View:PdfViewPosition):PdfRegionInput|undefined
{
	const {Left,Top,Right,Bottom,Point}=View;
	let Width=Right-Left, Height=Bottom-Top;
	if(!Point && Width>.88 && Height>.88) { return; }
	Width=Math.min(1,Math.max(.35,Width));
	Height=Point ? Math.min(.21,Math.max(.10,Height*.65)) : Math.max(.12,Height);
	const Mid=Point ?? {X:(Left+Right)/2,Y:(Top+Bottom)/2};
	return {X:rounded(Math.max(0,Math.min(1-Width,Mid.X-Width/2))),Y:rounded(Math.max(0,Math.min(1-Height,Mid.Y-Height/2))),
		Width:rounded(Width),Height:rounded(Height)};
}

export function pdf_spot_label(View?:PdfViewPosition):string
{
	const V=pdf_view_position(View);
	if(!V) { return ""; }
	if(!V.Point && V.Bottom-V.Top>.88 && V.Right-V.Left>.88) { return V.Top===0 && V.Left===0 && V.Bottom===1 && V.Right===1 ? "整页可见" : "大部分可见"; }
	const Y=V.Point?.Y ?? (V.Top+V.Bottom)/2;
	return (Y<1/3?"上部":Y>2/3?"下部":"中部")+(V.Point?"点选":"可见");
}

interface Tap
{
	View:FileView;
	Path:string;
	Surface:HTMLElement;
	Scroller:HTMLElement;
	At:Point;
	Bounds:DOMRect;
	Rotation:number;
	Page:number;
}

function rendered_page(View:FileView, Surface:HTMLElement)
{
	const Element=Surface.parentElement;
	const Page=Number(Element?.dataset.pageNumber);
	if(!Number.isSafeInteger(Page) || Page<1) { return; }
	const Native=pdf_viewer_child(View)?.pdfViewer?.pdfViewer?.getPageView?.(Page-1);
	if(!Native?.viewport || Native.div!==Element) { return; }
	return {Page, Rotation:((Native.viewport.rotation%360)+360)%360};
}

export class PdfReadingSpot
{
	private Down?:{Id:number; X:number; Y:number; Surface:HTMLElement};
	private Tap?:Tap;
	get selected():number|undefined { return this.Tap?.Page; }
	clear():boolean
	{
		const Changed=!!this.Tap;
		this.Down=undefined;
		this.Tap=undefined;
		return Changed;
	}
	scroll(Target:EventTarget|null):boolean
	{
		return !!this.Tap && Target===this.Tap.Scroller && this.clear();
	}
	start(Event:PointerEvent):void
	{
		this.Down=undefined;
		if(!Event.isPrimary || Event.button || Event.ctrlKey || Event.metaKey || Event.shiftKey || Event.altKey) { return; }
		const Target=Event.target as Element|null;
		if(!Target?.closest || Target.closest("a,button,input,textarea,[contenteditable=true],.annotationLayer,.codex-pdf-box")) { return; }
		const Surface=Target.closest(".pdf-viewer-container .page[data-page-number]")?.querySelector<HTMLElement>(":scope > .canvasWrapper");
		if(Surface) { this.Down={Id:Event.pointerId,X:Event.clientX,Y:Event.clientY,Surface}; }
	}
	finish(View:FileView|undefined, Event:PointerEvent):boolean
	{
		const Down=this.Down;
		this.Down=undefined;
		if(!Down || Down.Id!==Event.pointerId || !View?.file || !View.containerEl.contains(Down.Surface)) { return false; }
		const Changed=this.clear();
		const Surface=Down.Surface, Scroller=Surface.closest<HTMLElement>(".pdf-viewer-container");
		const Selection=Surface.ownerDocument.getSelection();
		if(!Scroller || Event.type!=="pointerup" || !Event.isPrimary || Event.button || Math.hypot(Event.clientX-Down.X,Event.clientY-Down.Y)>5 ||
			Selection && !Selection.isCollapsed && Surface.parentElement?.contains(Selection.anchorNode)) { return Changed; }
		const Native=rendered_page(View,Surface);
		if(!Native) { return Changed; }
		const At={X:Event.clientX,Y:Event.clientY}, Bounds=Surface.getBoundingClientRect();
		if(!visible_part(Bounds,Scroller.getBoundingClientRect(),Native.Rotation,At)?.Point) { return Changed; }
		this.Tap={View,Path:View.file.path,Surface,Scroller,At,Bounds,...Native};
		return true;
	}

	// Only examine rendered canvas wrappers, not every placeholder in a long
	// book. A tap can select the smaller visible page in a two-page spread.
	position(View:FileView):{Page:number; View:PdfViewPosition}|undefined
	{
		const Scroller=View.containerEl.querySelector<HTMLElement>(".pdf-viewer-container");
		if(!Scroller) { return; }
		const Bounds=Scroller.getBoundingClientRect();
		let Best:{Page:number; View:PdfViewPosition}|undefined, Area=0;
		for(const Surface of Scroller.querySelectorAll<HTMLElement>(".page[data-page-number] > .canvasWrapper"))
		{
			const Rect=Surface.getBoundingClientRect();
			const Visible=(Math.max(0,Math.min(Bounds.right,Rect.right)-Math.max(Bounds.left,Rect.left)))*
				(Math.max(0,Math.min(Bounds.bottom,Rect.bottom)-Math.max(Bounds.top,Rect.top)));
			if(!Visible) { continue; }
			const Native=rendered_page(View,Surface);
			if(!Native) { continue; }
			const Tap=this.Tap;
			const StillHere=Tap && Tap.View===View && Tap.Surface===Surface && Tap.Page===Native.Page &&
				Tap.Path===View.file?.path && Tap.Rotation===Native.Rotation &&
				(["top","left","bottom","right"] as const).every(K=>Math.abs(Rect[K]-Tap.Bounds[K])<1);
			const At=visible_part(Rect,Bounds,Native.Rotation,StillHere?Tap.At:undefined);
			if(!At) { continue; }
			if(At.Point) { return {Page:Native.Page,View:At}; }
			if(Visible>Area) { Best={Page:Native.Page,View:At}; Area=Visible; }
		}
		this.Tap=undefined;
		return Best;
	}
}
