import { loadPdfJs, type App, type TFile } from "obsidian";
import { pdf_hash, validate_region, type PdfRegion } from "./types";

export const PdfByteLimit = 80 * 1024 * 1024;

export function pdf_document_task(Library: Awaited<ReturnType<typeof loadPdfJs>>, Bytes: ArrayBuffer)
{
	return Library.getDocument({ data: new Uint8Array(Bytes), isEvalSupported: false, enableXfa: false, cMapUrl: "/lib/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/lib/pdfjs/standard_fonts/", wasmUrl: "/lib/pdfjs/wasm/" });
}

/** One verified PDF.js document per open preview, not one file load per page. */
export async function open_pdf_preview(AppValue: App, File: TFile, Signal: AbortSignal, Version?: string)
{
	if(File.stat.size > PdfByteLimit) { throw Error("超过 80 MB 的 PDF 请打开原文阅读"); }
	const Path = File.path, Stamp = File.stat.mtime, Size = File.stat.size;
	const Check = () =>
	{
		if(Signal.aborted || File.path !== Path || File.stat.mtime !== Stamp || File.stat.size !== Size ||
			(Version && AppValue.vault.getFileByPath(Path) !== File)) { throw Error("PDF 已变化或预览已关闭"); }
	};
	Check();
	const Bytes = await AppValue.vault.readBinary(File);
	if(Bytes.byteLength > PdfByteLimit) { throw Error("超过 80 MB 的 PDF 请打开原文阅读"); }
	Check();
	if(Version && await pdf_hash(Bytes) !== Version) { throw Error("PDF 版本已变化，无法按旧页码预览"); }
	Check();
	const Library = await loadPdfJs();
	Check();
	const Loading = pdf_document_task(Library, Bytes);
	let Destroyed: Promise<unknown> | undefined;
	const Release = () =>
	{
		Signal.removeEventListener("abort", Release);
		return Destroyed ??= Loading.destroy().catch(() => {});
	};
	Signal.addEventListener("abort", Release, { once: true });
	try
	{
		const Document = await Loading.promise;
		Check();
		const draw = async (NumberValue: number, Canvas: HTMLCanvasElement, Crop?:PdfRegion) =>
		{
			Check();
			if(Destroyed) { throw Error("PDF 预览已关闭"); }
			if(!Number.isSafeInteger(NumberValue) || NumberValue < 1) { throw Error("PDF 链接页码无效"); }
			if(NumberValue > Document.numPages) { throw Error("PDF 链接页码超出文件范围"); }
			if(Crop) { validate_region(Crop,true); }
			const Rotation=Crop ? {rotation:Crop.Rotation} : {};
			const Page = await Document.getPage(NumberValue), Base = Page.getViewport({ scale: 1, ...Rotation });
			Check();
			const W=Crop?.Width??1, H=Crop?.Height??1;
			const Viewport = Page.getViewport({ scale: Math.min(Crop?20:2, 1_200 / Math.max(Base.width*W, Base.height*H)), ...Rotation });
			Canvas.width = Math.ceil(Viewport.width*W); Canvas.height = Math.ceil(Viewport.height*H);
			const Context = Canvas.getContext("2d");
			if(!Context) { throw Error("当前设备无法绘制 PDF 页"); }
			await Page.render({ canvasContext: Context, viewport: Viewport, background: "white", intent: "print",
				...(Crop?{transform:[1,0,0,1,-Viewport.width*Crop.X,-Viewport.height*Crop.Y]}:{}) }).promise;
			Check();
		};
		return { draw, close: Release };
	}
	catch(ErrorValue) { await Release(); throw ErrorValue; }
}

/** Display one linked page without capturing, indexing, or retaining any model attachment. */
export async function render_pdf_page(AppValue: App, File: TFile, NumberValue: number, Canvas: HTMLCanvasElement, Signal: AbortSignal): Promise<void>
{
	if(!Number.isSafeInteger(NumberValue) || NumberValue < 1) { throw Error("PDF 链接页码无效"); }
	const Preview = await open_pdf_preview(AppValue, File, Signal);
	try { await Preview.draw(NumberValue, Canvas); }
	finally { await Preview.close(); }
}
