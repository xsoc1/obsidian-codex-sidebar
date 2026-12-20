import { loadPdfJs, type App, type FileView, type TFile, type View } from "obsidian";
import { bound_text, type ContextSnapshot } from "../prompt";
import type { PdfReadDocument } from "./lookup";
import { pdf_outline } from "./outline";
import { page_geometry, positioned_text } from "./layout-render";
import { reading_object } from "./object-layout";
import { page_labels } from "./book-turn";
import { jpeg_info, PdfImageLimit, pdf_hash, validate_region, validate_pdf, type PdfCaptureRequest, type PdfRegionInput, type PdfRegion } from "./types";
import type { PdfImages } from "./image-store";
import { pdf_region, pdf_selected_text, validated_pdf_target, type PdfTarget } from "./target";
import { combine_pdf_image } from "../composer-material";
import { pdf_document_task, PdfByteLimit } from "./page-preview";

// Cheaply discard known stale entries while listing the local indexes.
// A stat match alone is never sufficient to verify a source or a link.
export function pdf_stamp(File:TFile):string { return File.stat.mtime+":"+File.stat.size; }

export function is_pdf_view(ViewValue: View | null | undefined): ViewValue is FileView & { getViewType(): "pdf" }
{
	return !!ViewValue && ViewValue.getViewType() === "pdf" && (ViewValue as FileView).file?.extension.toLowerCase() === "pdf";
}

export function pdf_location(Root: HTMLElement, Kind: "选区" | "当前位置"): { Pages: number[]; SelectedText: string; Truncated: boolean } | null
{
	const SelectionValue = Kind === "选区" ? Root.ownerDocument.defaultView?.getSelection() : null;
	const RangeValue = SelectionValue?.rangeCount ? SelectionValue.getRangeAt(0) : null;
	const Selected = Kind === "选区" && !!RangeValue && !RangeValue.collapsed && Root.contains(RangeValue.commonAncestorContainer) && !!SelectionValue?.toString().trim();
	if(Kind === "选区" && !Selected) { return null; }
	const Bounds = (Root.querySelector(".pdf-viewer-container") ?? Root).getBoundingClientRect();
	const Candidates: { Number: number; Area: number }[] = [];
	for(const Page of Root.querySelectorAll<HTMLElement>(".page[data-page-number]"))
	{
		const NumberValue = Number(Page.dataset.pageNumber);
		if(!Number.isInteger(NumberValue) || NumberValue < 1) { continue; }
		const Rect = Page.getBoundingClientRect();
		const Area = Math.max(0, Math.min(Rect.bottom, Bounds.bottom) - Math.max(Rect.top, Bounds.top)) * Math.max(0, Math.min(Rect.right, Bounds.right) - Math.max(Rect.left, Bounds.left));
		if(Selected ? RangeValue!.intersectsNode(Page) : Area > 0) { Candidates.push({ Number: NumberValue, Area }); }
	}
	if(!Candidates.length)
	{
		if(Selected) { throw new Error("无法定位 PDF 选区页码, 请用“选择 PDF 页”指定页面"); }
		const Input = Root.querySelector<HTMLInputElement>(".pdf-page-input, .page-number-input, #pageNumber");
		const Page = Number(Input?.value);
		if(!Number.isInteger(Page) || Page < 1) { throw new Error("无法定位当前 PDF 页, 请用“选择 PDF 页”指定页面"); }
		return { Pages: [Page], SelectedText: "", Truncated: false };
	}
	if(!Selected) { Candidates.sort((A, B) => B.Area - A.Area); }
	const Pages = Selected ? [...new Set(Candidates.map(Value => Value.Number))].sort((A, B) => A - B) : [Candidates[0].Number];
	return { Pages: Pages.slice(0, 2), SelectedText: Selected ? SelectionValue!.toString() : "", Truncated: Pages.length > 2 };
}

export class PdfReader
{
	private Documents = new Map<string, Promise<{ Document: any; Version: string }>>();
	private Positions = new Map<string, { Page: number; Stamp: number; Size: number }>();
	private Closed = false;
	constructor(private App: App, private Images: PdfImages, private Load = loadPdfJs) { }

	private async document(File: TFile): Promise<{ Document: any; Version: string }>
	{
		if(this.Closed) { throw new Error("PDF 阅读器已关闭"); }
		if(File.extension.toLowerCase() !== "pdf" || File.stat.size > PdfByteLimit) { throw new Error("请选择不超过 80 MB 的 PDF"); }
		const Key = File.path + ":" + File.stat.mtime + ":" + File.stat.size;
		let Pending = this.Documents.get(Key);
		if(!Pending)
		{
			Pending = (async () =>
			{
				const BufferValue = await this.App.vault.readBinary(File);
				if(BufferValue.byteLength > PdfByteLimit) { throw new Error("PDF 超过 80 MB 上限"); }
				const Version = await pdf_hash(BufferValue);
				const Library = await this.Load();
				const Document = await pdf_document_task(Library, BufferValue).promise;
				if(this.Closed) { await Document.destroy(); throw new Error("PDF 捕获已取消"); }
				if(Document.numPages < 1 || Document.numPages > 10000) { await Document.destroy(); throw new Error("PDF 页数超出支持范围"); }
				return { Document, Version };
			})();
			this.Documents.set(Key, Pending);
			void Pending.catch(() => { if(this.Documents.get(Key) === Pending) { this.Documents.delete(Key); } });
			while(this.Documents.size > 2)
			{
				const First = this.Documents.keys().next().value!;
				const Old = this.Documents.get(First)!; this.Documents.delete(First);
				void Old.then(Value => Value.Document.destroy()).catch(() => {});
			}
		}
		return Pending;
	}

	// Unlike capture(), a lookup never changes the selected area, the last
	// reading position, or the user's image cache.
	async open_lookup(Path:string, Signal:AbortSignal):Promise<PdfReadDocument>
	{
		const File=this.App.vault.getFileByPath(Path);
		if(!File || File.path!==Path) { throw Error("当前笔记库找不到原 PDF，请重新定位"); }
		const Stamp=File.stat.mtime, Size=File.stat.size;
		const check=()=>
		{
			if(this.Closed || Signal.aborted || this.App.vault.getFileByPath(Path)!==File || File.path!==Path || File.stat.mtime!==Stamp || File.stat.size!==Size)
			{ throw Error("原 PDF 已变化或补读已取消，未返回内容"); }
		};
		check();
		const Loaded=await this.document(File);
		check();
		const Doc=Loaded.Document;
		let TextPoint:number|undefined;
		const render=async(N:number, Rotation?:number, Area?:PdfRegionInput)=>
		{
			check();
			const Page=await Doc.getPage(N); check();
			const Options=Rotation===undefined ? {} : {rotation:Rotation};
			const Base=Page.getViewport({scale:1,...Options});
			const Width=Area?.Width??1, Height=Area?.Height??1;
			const Scale=Math.min(20,1599/Math.max(Base.width*Width,Base.height*Height));
			if(!Number.isFinite(Scale) || Scale<=0) { throw Error("PDF 页尺寸无效"); }
			const Viewport=Page.getViewport({scale:Scale,...Options});
			const Region=Area ? {...Area,PageWidth:Base.width,PageHeight:Base.height,Rotation:Base.rotation,Scale} : undefined;
			if(Region) { validate_region(Region,true); }
			const Canvas=document.createElement("canvas");
			Canvas.width=Math.ceil(Viewport.width*Width); Canvas.height=Math.ceil(Viewport.height*Height);
			try
			{
				const Context=Canvas.getContext("2d");
				if(!Context) { throw Error("无法绘制 PDF 页图"); }
				const Task=Page.render({canvasContext:Context,viewport:Viewport,background:"white",intent:"print",
					...(Area?{transform:[1,0,0,1,-Viewport.width*Area.X,-Viewport.height*Area.Y]}:{})});
				const Cancel=()=>Task.cancel();
				Signal.addEventListener("abort",Cancel,{once:true});
				const Timer=setTimeout(Cancel,15000);
				try { await Task.promise; }
				finally { clearTimeout(Timer); Signal.removeEventListener("abort",Cancel); }
				check();
				let Data=Canvas.toDataURL("image/jpeg",0.87);
				if(Data.length>PdfImageLimit) { Data=Canvas.toDataURL("image/jpeg",0.64); }
				jpeg_info(Data);
				return {Url:Data,Region};
			}
			finally { Canvas.width=Canvas.height=0; Page.cleanup?.(); }
		};
		return {
			check, Version:Loaded.Version, Stamp:pdf_stamp(File), Pages:Doc.numPages, outline:pdf_outline(Doc),
			labels:async()=>{
				check();
				const Labels=await Doc.getPageLabels?.().catch(()=>null);
				check();
				return page_labels(Labels,Doc.numPages);
			},
			object:async(N,View,Current,Track)=>{
				const Layout=await page_geometry(Doc,N,View.Rotation,Signal,Current);
				Current();
				return Layout && reading_object(Layout,View,Track);
			},
			textPoint:()=>TextPoint,
			text:async (N,View)=>
			{
				check();
				const Page=await Doc.getPage(N); check();
				const Content=await Page.getTextContent(); check();
				const Value=positioned_text(Content.items,View ? Page.getViewport({scale:1,rotation:View.Rotation}) : undefined,View);
				if(View) { TextPoint=Value.Offset; }
				return Value.Text;
			},
			image:async (N,Rotation)=>(await render(N,Rotation)).Url,
			focus:async (N,Rotation,Area)=>
			{
				const {Url,Region}=await render(N,Rotation,Area);
				return {Url, Region:Region!};
			}
		};
	}

	async page_count(File: TFile): Promise<number>
	{
		return (await this.document(File)).Document.numPages;
	}
	remember_page(File: TFile, Page: number): void { if(Number.isSafeInteger(Page) && Page > 0) { this.Positions.set(File.path, { Page, Stamp: File.stat.mtime, Size: File.stat.size }); } }
	last_page(File: TFile): number | null { const Last = this.Positions.get(File.path); return Last && Last.Stamp === File.stat.mtime && Last.Size === File.stat.size ? Last.Page : null; }
	async image_data(Id: string): Promise<string> { return this.Images.get(Id); }
	async verify_snapshot(Snapshot: ContextSnapshot): Promise<void>
	{
		if(!Snapshot.Pdf && !Snapshot.PdfTarget) { return; }
		const File = this.App.vault.getFileByPath(Snapshot.Path);
		if(!File || !Snapshot.Version) { throw new Error(`PDF 来源已变化或缺失: ${Snapshot.Path}; 草稿与原快照保留, 请重新核对附件`); }
		const Path = File.path, Stamp = File.stat.mtime, Size = File.stat.size;
		const Check = () => { if(this.Closed || File.path !== Path || File.stat.mtime !== Stamp || File.stat.size !== Size) { throw new Error("PDF 在发送核验期间变化; 原输入和快照保留, 请重新核对附件"); } };
		if((await this.document(File)).Version !== Snapshot.Version) { throw new Error(`PDF 来源已变化或缺失: ${Snapshot.Path}; 草稿与原快照保留, 请重新核对附件`); }
		Check();
		if(Snapshot.Pdf) { validate_pdf(Snapshot.Pdf); for(const Page of Snapshot.Pdf.Pages) { await this.Images.get(Page.Image.Id); } }
		Check();
	}
	async capture_same_page_image(Selection: ContextSnapshot, Requests: (number | PdfCaptureRequest)[], Owner: Document, Signal?: AbortSignal): Promise<ContextSnapshot>
	{
		const Original = structuredClone(Selection), Page = Original.PdfTarget?.Kind === "text" ? Original.PdfTarget.Page : null;
		if(Page === null || !Original.Version || !Requests.length || Requests.some(R => (typeof R === "number" ? R : R.Number) !== Page)) { throw new Error("补图仅限原文字选区的同一路径、内容版本与实际页码; 原选择保留"); }
		if((Original.Pdf?.Pages.length ?? 0) + Requests.length > 2) { throw new Error("手动附件中的整页与局部图合计最多两张; 原选择保留"); }
		const File = this.App.vault.getFileByPath(Original.Path);
		if(!File) { throw new Error("原 PDF 已不存在; 原选择保留"); }
		const Image = await this.capture(File, Requests.map(R => ({ ...(typeof R === "number" ? { Number: R } : R), Version: Original.Version })), Owner, "当前位置", "", false, Signal);
		return combine_pdf_image(Original, Image);
	}

	async capture_target(File: TFile, Target: PdfTarget, OwnerDocument: Document, Signal?: AbortSignal, SelectedText?: string, Rotation?: number): Promise<ContextSnapshot>
	{
		Target = validated_pdf_target(Target);
		const Path = File.path, Stamp = File.stat.mtime, Size = File.stat.size;
		const Check = () =>
		{
			if(Signal?.aborted || this.Closed || File.path !== Path || File.stat.mtime !== Stamp || File.stat.size !== Size)
			{
				throw new Error("PDF 已变化或捕获已取消, 请重新选择");
			}
		};
		Check();
		const Loaded = await this.document(File);
		if(Target.Page > Loaded.Document.numPages) { throw new Error("PDF 链接页码超出文件范围"); }
		const Page = await Loaded.Document.getPage(Target.Page);
		Check();
		if(Target.Kind === "rect")
		{
			if(Rotation !== undefined && ![0, 90, 180, 270].includes(Rotation)) { throw new Error("PDF 框选的页面角度无效"); }
			const Region = pdf_region(Target, Page.getViewport({ scale: 1, ...(Rotation === undefined ? {} : { rotation: Rotation }) }));
			const Snapshot = await this.capture(File, [{ Number: Target.Page, Kind: "region", Region, Version: Loaded.Version, Rotation }], OwnerDocument, "选区", "", false, Signal);
			Check();
			return { ...Snapshot, PdfTarget: structuredClone(Target) };
		}
		const Content = await Page.getTextContent({ disableNormalization: true });
		const Reconstructed = pdf_selected_text(Target, Content.items.filter((Item: { str?: unknown }) => typeof Item.str === "string"));
		const Text = bound_text(SelectedText?.trim() || Reconstructed, 12000);
		Check();
		this.remember_page(File, Target.Page);
		return {
			Path, Mode: "阅读", Kind: "选区", Text: "", SelectedText: Text.Text, LineStart: null, LineEnd: null,
			Heading: `PDF 第 ${Target.Page} 页选段`, Mapping: "PDF文本层", CapturedAt: new Date().toISOString(), Truncated: Text.Truncated,
			SelectedTruncated: Text.Truncated, ContextTruncated: false,
			Version: Loaded.Version, PdfTarget: structuredClone(Target)
		};
	}

	async capture(File: TFile, Pages: (number | PdfCaptureRequest)[], OwnerDocument: Document, Kind: "选区" | "当前位置" = "当前位置", SelectedText = "", Truncated = false, Signal?: AbortSignal, Remember = true): Promise<ContextSnapshot>
	{
		if(Signal?.aborted) { throw new Error("PDF 捕获已取消"); }
		const Path = File.path, Stamp = File.stat.mtime, Size = File.stat.size;
		const Loaded = await this.document(File);
		const Requests: (PdfCaptureRequest & { Kind: "page" | "region" })[] = Pages.map(Value => typeof Value === "number" ? { Number: Value, Kind: "page" as const } : { ...Value, Kind: Value.Kind ?? "page" });
		const Keys = new Set<string>(), Regions = Requests.some(R => R.Kind === "region");
		if(!Requests.length || Requests.length > 2 || Requests.some((R, I) => !Number.isInteger(R.Number) || R.Number < 1 || R.Number > Loaded.Document.numPages || (I > 0 && R.Number < Requests[I - 1].Number) || !["page", "region"].includes(R.Kind))) { throw new Error("PDF 页码或图像数量无效, 手动附件最多两张图 (整页和局部图共同计数)"); }
		for(const R of Requests)
		{
			if(R.Version && R.Version !== Loaded.Version) { throw new Error("PDF 在区域选择后已变化, 请重新预览并选择区域"); }
			if(R.Kind === "region")
			{
				validate_region(R.Region!);
				if(R.Rotation !== undefined && ![0, 90, 180, 270].includes(R.Rotation)) { throw new Error("PDF 局部区域的旋转角度无效"); }
			}
			else if(R.Region || R.Rotation !== undefined) { throw new Error("整页图不能携带局部裁切区域或角度"); }
			const Key = JSON.stringify([R.Number, R.Kind, R.Region]); if(Keys.has(Key)) { throw new Error("PDF 捕获来源重复"); } Keys.add(Key);
		}
		const Result: NonNullable<ContextSnapshot["Pdf"]>["Pages"] = [];
		const Text: string[] = [];
		for(const Request of Requests)
		{
			if(Signal?.aborted) { throw new Error("PDF 捕获已取消"); }
			const NumberValue = Request.Number;
			const Page = await Loaded.Document.getPage(NumberValue);
			const PageText = Request.Kind === "region" ? "" : (await Page.getTextContent()).items.map((Item: any) => typeof Item.str === "string" ? Item.str + (Item.hasEOL ? "\n" : " ") : "").join("").trim();
			const RotationOption = Request.Rotation === undefined ? {} : { rotation: Request.Rotation };
			const Initial = Page.getViewport({ scale: 1, ...RotationOption });
			if(![Initial.width, Initial.height].every(Value => Number.isFinite(Value) && Value > 0)) { throw new Error("PDF 页面尺寸无效"); }
			const Region = Request.Region;
			const Scale = Region ? Math.min(20, 1600 / Math.max(Initial.width * Region.Width, Initial.height * Region.Height)) : Math.min(2.5, 1600 / Math.max(Initial.width, Initial.height));
			const Viewport = Page.getViewport({ scale: Scale, ...RotationOption });
			const Geometry: PdfRegion | undefined = Region ? { ...Region, PageWidth: Initial.width, PageHeight: Initial.height, Scale, Rotation: ((Initial.rotation ?? Page.rotate ?? 0) % 360 + 360) % 360 } : undefined;
			const Canvas = OwnerDocument.createElement("canvas");
			Canvas.width = Math.max(1, Math.floor(Viewport.width * (Region?.Width ?? 1))); Canvas.height = Math.max(1, Math.floor(Viewport.height * (Region?.Height ?? 1)));
			const Context = Canvas.getContext("2d");
			if(!Context) { throw new Error("此设备无法渲染 PDF 页图"); }
			try
			{
				const Render = Page.render({ canvasContext: Context, viewport: Viewport, background: "white", intent: "print", ...(Region ? { transform: [1, 0, 0, 1, -Viewport.width * Region.X, -Viewport.height * Region.Y] } : {}) });
				const Abort = () => Render.cancel(); Signal?.addEventListener("abort", Abort, { once: true });
				let Timer: ReturnType<typeof setTimeout> | undefined;
				try
				{
					await Promise.race([Render.promise, new Promise<never>((_, Reject) => { Timer = setTimeout(() => { Render.cancel(); Reject(new Error("PDF 页图渲染超时, 请减少页面并重试")); }, 30000); })]);
				}
				finally { clearTimeout(Timer); Signal?.removeEventListener("abort", Abort); }
				if(this.Closed || Signal?.aborted) { throw new Error("PDF 捕获已取消"); }
				const Origin = Regions ? { Kind: Request.Kind, ...(Geometry ? { Region: Geometry } : {}) } : undefined;
				const Image = await this.Images.put(Canvas.toDataURL("image/jpeg", 0.88), Origin);
				Result.push({ Number: NumberValue, TextLayer: !!PageText, Image, ...(Origin ?? {}) });
				Text.push(`[PDF 第 ${NumberValue} 页${Region ? " 局部放大图" : " 整页图"}]\n${Region ? "区域只含所选矩形图像, 不将整页文字层冒充为区域文字. 坐标与缩放关系: " + JSON.stringify(Geometry) : PageText || "无可用文字层, 请依据附带页图识读. 不清楚的符号应明确说明."}`);
			}
			finally { Canvas.width = Canvas.height = 0; }
		}
		if(Signal?.aborted || this.Closed || File.path !== Path || File.stat.mtime !== Stamp || File.stat.size !== Size) { throw new Error("PDF 在捕获期间变化或已取消, 请重新捕获"); }
		const Bounded = bound_text(Text.join("\n\n"));
		const Pdf: NonNullable<ContextSnapshot["Pdf"]> = { schemaVersion: Regions ? 2 : 1, ReadOnly: true, PageCount: Loaded.Document.numPages, Pages: Result }; validate_pdf(Pdf);
		if(Remember) { this.remember_page(File, Requests[0].Number); }
		return { Path, Mode: "阅读", Kind, Text: Bounded.Text, SelectedText: bound_text(SelectedText, 12000).Text, LineStart: null, LineEnd: null, Heading: `PDF 第 ${Requests.map(R => R.Number).join(", ")} 页${Regions ? " (含局部图)" : ""}`, Mapping: Result.every(Value => Value.TextLayer) ? "PDF文本层" : "PDF页图", CapturedAt: new Date().toISOString(), Truncated: Truncated || Bounded.Truncated || SelectedText.length > 12000, SelectedTruncated: SelectedText.length > 12000, ContextTruncated: Truncated || Bounded.Truncated, Version: Loaded.Version, Pdf };
	}

	close(): void
	{
		this.Closed = true;
		for(const Pending of this.Documents.values()) { void Pending.then(Value => Value.Document.destroy()).catch(() => {}); }
		this.Documents.clear();
	}
}
