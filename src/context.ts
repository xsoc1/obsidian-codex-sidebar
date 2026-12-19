import { MarkdownView, type FileView, type TFile, type MarkdownPostProcessorContext, type App } from "obsidian";
import { bound_text, heading_at, type ContextSnapshot } from "./prompt";
import { version_of } from "./edit/document";
import { PdfReader, is_pdf_view, pdf_location } from "./pdf/reader";
import { BrowserPdfImages, type PdfImages } from "./pdf/image-store";
import { context_window, index_markdown, type ContextWindow } from "./markdown-blocks";
import type { PdfCaptureRequest } from "./pdf/types";
import { native_pdf_text_target } from "./pdf/native-view";
import { PdfReadingSpot } from "./pdf/reading-spot";
import { PdfTextRangeError, type PdfTarget } from "./pdf/target";
import { editor_position, position_snapshot, preview_position } from "./reading-position";
import { flash_source } from "./interactive/reading-link";
import { safe_source_path } from "./safe-source-path";

type CaptureDocument = { Path: string; Index: ReturnType<typeof index_markdown>; Version?: Promise<string> };

export class ContextCapture
{
	private Blocks = new WeakMap<Element, MarkdownPostProcessorContext>();
	LastView: MarkdownView | FileView | null = null;
	Snapshot: ContextSnapshot | null = null;
	readonly Pdf: PdfReader;
	readonly Spot = new PdfReadingSpot();
	PdfPending = 0;
	Suspended = false;
	private Generation = 0;
	private LastPath = "";
	private Document: CaptureDocument | null = null;

	private document_for(Path: string, Source: string)
	{
		if(this.Document?.Path !== Path || this.Document.Index.Source !== Source) { this.Document = { Path, Index: index_markdown(Source) }; }
		return this.Document;
	}

	constructor(private App: App, Images: PdfImages = new BrowserPdfImages(App.vault.getName()))
	{
		this.Pdf = new PdfReader(App, Images);
	}

	register_block(ElementValue: HTMLElement, Context: MarkdownPostProcessorContext): void
	{
		ElementValue.dataset.codexSource = Context.sourcePath;
		this.Blocks.set(ElementValue, Context);
	}

	track_view(): void
	{
		const ActiveFile = this.App.workspace.getActiveFile();
		const Active = this.App.workspace.activeLeaf?.view;
		// When the sidebar takes focus, prefer the actual reading pane over another tab of the same file.
		const Recent = this.App.workspace.getMostRecentLeaf?.()?.view;
		const Reader = Recent instanceof MarkdownView || is_pdf_view(Recent) ? Recent : null;
		const View = this.App.workspace.getActiveViewOfType(MarkdownView)
			?? (is_pdf_view(Active) ? Active : null)
			?? (Reader && (!ActiveFile || Reader.file?.path === ActiveFile.path) ? Reader : null)
			?? (this.LastView?.containerEl.isConnected && this.LastView.file?.path === ActiveFile?.path ? this.LastView : null)
			?? this.App.workspace.getLeavesOfType("pdf").map(Leaf => Leaf.view).find(Value => is_pdf_view(Value) && Value.file?.path === ActiveFile?.path)
			?? this.App.workspace.getLeavesOfType("markdown").map(Leaf => Leaf.view)
				.find(Value => Value instanceof MarkdownView && Value.file?.path === ActiveFile?.path)
			?? (!ActiveFile && !Recent && this.LastView?.containerEl.isConnected ? this.LastView : null);
		const Path = (View as FileView | null)?.file?.path ?? "";
		if(this.LastView !== View || this.LastPath !== Path)
		{
			this.Spot.clear();
			this.clear();
			this.LastView = View as MarkdownView | FileView | null;
			this.LastPath = Path;
		}
	}

	highlight(Path: string, Line: number): void
	{
		const View = this.App.workspace.getActiveViewOfType(MarkdownView);
		if(View?.file?.path === Path) { flash_source(View, Path, Line, this.Blocks); }
	}

	reading_path(): string | null
	{
		const View = this.LastView;
		if(this.Suspended || !View?.file || !View.containerEl.isConnected || !(View instanceof MarkdownView || is_pdf_view(View))) { return null; }
		try { return safe_source_path(View.file.path); } catch { return null; }
	}

	reading_position(): ContextSnapshot | null
	{
		const Path = this.reading_path(), View = this.LastView;
		if(!Path || !View) { return null; }
		const Mode = View instanceof MarkdownView && View.getMode() !== "preview" ? "编辑" : "阅读";
		try
		{
			if(View instanceof MarkdownView)
			{
				return position_snapshot(Path, Mode, Mode === "编辑" ? editor_position(View) : preview_position(View, this.Blocks));
			}
			const At=this.Spot.position(View);
			return position_snapshot(Path, Mode, At ?? { Page: pdf_location(View.containerEl, "当前位置")?.Pages[0] });
		}
		catch { return position_snapshot(Path, Mode, {}); } // The reader may still be laying out this file.
	}

	async capture(Kind: "选区" | "当前位置", View = this.LastView, Signal?: AbortSignal, NearReader = false): Promise<ContextSnapshot | null>
	{
		if(Signal?.aborted || this.Suspended || !View?.file || !View.containerEl.isConnected)
		{
			return null;
		}
		const Path = View.file.path;
		if(is_pdf_view(View))
		{
			const Location = pdf_location(View.containerEl, Kind);
			if(!Location) { return null; }
			if(Kind === "选区" && Location.Pages.length === 1)
			{
				const Target = native_pdf_text_target(View, Location.Pages[0]);
				if(Target)
				{
					const File = View.file!, Owner = View.containerEl.ownerDocument, { mtime: Stamp, size: Size } = File.stat;
					return this.pdf_capture(async () =>
					{
						try { return await this.Pdf.capture_target(File, Target, Owner, Signal, Location.SelectedText); }
						catch(ErrorValue)
						{
							if(!(ErrorValue instanceof PdfTextRangeError) || File.path !== Path || File.stat.mtime !== Stamp || File.stat.size !== Size) { throw ErrorValue; }
							return this.Pdf.capture(File, Location.Pages, Owner, Kind, Location.SelectedText, Location.Truncated, Signal);
						}
					}, Signal, true);
				}
			}
			return this.capture_pdf(View.file!, Location.Pages, View.containerEl.ownerDocument, Kind, Location.SelectedText, Location.Truncated, Signal);
		}
		if(!(View instanceof MarkdownView)) { return null; }
		let Generation: number;
		let Document: CaptureDocument | undefined;
		let Text = "";
		let SelectedText = "";
		let Start: number | null = null;
		let End: number | null = null;
		let FocusLine: number | undefined;
		let Mapping: ContextSnapshot["Mapping"] = "源文本";
		let Selection: ContextSnapshot["Selection"];
		let Explanation: ContextWindow | undefined;
		const Mode = View.getMode() === "preview" ? "阅读" : "编辑";
		let ContextPath = Path;
		let ReadingOffset: number | undefined;
		if(NearReader && Kind === "当前位置")
		{
			// Use the same on-screen anchor as position-only chat. In reading mode,
			// a scroll estimate is not an editable source mapping.
			const At = Mode === "编辑" ? editor_position(View) : preview_position(View, this.Blocks);
			if(At.Line === undefined || (Mode === "阅读" && At.End === undefined)) { return null; }
			Generation = ++this.Generation;
			Document = this.document_for(Path, View.getViewData());
			const Index = Document.Index;
			if(!Number.isSafeInteger(At.Line) || At.Line < 0 || At.Line >= Index.Lines.length) { return null; }
			const Offset = Mode === "编辑" ? At.Offset : Index.Offsets[At.Line];
			if(Offset === undefined || Index.line_at(Offset) !== At.Line) { return null; }
			ReadingOffset = Offset;
			FocusLine = At.Line;
			Mapping = Mode === "阅读" ? "源块" : "源文本";
			const Block = Index.Blocks.find(B => B.From <= Offset && B.To >= Offset);
			// A long list or paragraph is not by itself a request to rewrite it.
			const Small = Block && Block.To - Block.From <= 4096;
			Start = Small ? Block.LineStart : At.Line;
			End = Small ? Block.LineEnd : At.Line;
			Text = Index.excerpt(Start, End);
			if(!Text.trim())
			{
				// Keep a blank insertion point between its immediate neighbours.
				Start = Math.max(0, At.Line - 1);
				End = Math.min(Index.Lines.length - 1, At.Line + 1);
				Text = Index.excerpt(Start, End);
				if(!Text.trim() || Text.length > 4096) { throw Error("当前位置附近没有可定位的短段落，请选中要修改的原文"); }
			}
		}
		else if(Mode === "编辑")
		{
			const Editor = View.editor;
			SelectedText = Kind === "选区" ? Editor.getSelection() : "";
			if(Kind === "选区" && !SelectedText.trim())
			{
				return null;
			}
			Generation = ++this.Generation;
			Document = this.document_for(Path, View.getViewData());
			const From = Editor.getCursor(Kind === "选区" ? "from" : "head");
			const To = Editor.getCursor(Kind === "选区" ? "to" : "head");
			if(Kind === "选区" && SelectedText) { Selection = { From: Editor.posToOffset(From), To: Editor.posToOffset(To) }; }
			FocusLine = From.line;
			const FromOffset = Editor.posToOffset(From), ToOffset = Editor.posToOffset(To);
			if(Kind === "选区") { Start = From.line; End = To.line; }
			else
			{
				const Block = Document.Index.Blocks.find(B => B.From <= FromOffset && B.To >= FromOffset);
				Start = Block?.LineStart ?? From.line; End = Block?.LineEnd ?? From.line;
			}
			Text = Document.Index.excerpt(Start, End);
			Explanation = context_window(Document.Index, FromOffset, ToOffset);
		}
		else
		{
			const DocumentValue = View.containerEl.ownerDocument;
			const SelectionValue = DocumentValue.defaultView?.getSelection();
			const RangeValue = SelectionValue?.rangeCount ? SelectionValue.getRangeAt(0) : null;
			const HasSelection = !!RangeValue && !RangeValue.collapsed && View.containerEl.contains(RangeValue.commonAncestorContainer);
			if(Kind === "选区" && !HasSelection)
			{
				return null;
			}
			Generation = ++this.Generation;
			SelectedText = Kind === "选区" ? SelectionValue?.toString() ?? "" : "";
			const Scroller = View.containerEl.querySelector(".markdown-preview-view") ?? View.containerEl;
			const Bounds = Kind === "选区" ? null : Scroller.getBoundingClientRect();
			const Sections: { Path: string; Start: number; End: number }[] = [];
			for(const ElementValue of View.containerEl.querySelectorAll<HTMLElement>("[data-codex-source]"))
			{
				if(Kind === "选区" && !RangeValue!.intersectsNode(ElementValue)) { continue; }
				const Rect = ElementValue.getBoundingClientRect();
				const Included = !Bounds || Rect.bottom > Bounds.top && Rect.top < Bounds.bottom;
				if(!Included || !Rect.height)
				{
					continue;
				}
				const Context = this.Blocks.get(ElementValue);
				const Info = Context?.getSectionInfo(ElementValue);
				if(Info)
				{
					Sections.push({ Path: Context!.sourcePath, Start: Info.lineStart, End: Info.lineEnd });
				}
			}
			const SourcePaths = new Set(Sections.map(Section => Section.Path));
			if(Sections.length && SourcePaths.size === 1)
			{
				ContextPath = Sections[0].Path;
				Start = Math.min(...Sections.map(Section => Section.Start));
				End = Math.max(...Sections.map(Section => Section.End));
				const ContextFile = this.App.vault.getFileByPath(ContextPath);
				const ContextSource = ContextPath === Path ? View.getViewData() : ContextFile ? await this.App.vault.cachedRead(ContextFile) : null;
				if(Signal?.aborted || Generation !== this.Generation) { return null; }
				if(ContextSource !== null)
				{
					Document = this.document_for(ContextPath, ContextSource);
					Text = Document.Index.excerpt(Start, End);
					Mapping = "源块";
					const From = Document.Index.Offsets[Start] ?? ContextSource.length + 1;
					Explanation = context_window(Document.Index, From, Math.min(ContextSource.length, From + Text.length));
				}
			}
			if(!Text)
			{
				if(Kind === "选区")
				{
					Text = SelectedText;
					Start = End = null;
					ContextPath = Path;
					Mapping = "渲染文本";
				}
				else
				{
					return null;
				}
			}
		}
		const Bounded = bound_text(Text);
		const ContextFile = this.App.vault.getFileByPath(ContextPath);
		Document ??= this.document_for(Path, View.getViewData());
		const { Lines: SourceLines, Headings: Parsed } = Document.Index;
		const CachedHeadings = ContextFile ? this.App.metadataCache.getFileCache(ContextFile)?.headings ?? [] : [];
		let Headings = Parsed;
		for(const Heading of CachedHeadings)
		{
			const Line = Heading.position.start.line;
			if(SourceLines[Line]?.trim() === Heading.heading && /^\s*(?:=+|-+)\s*$/.test(SourceLines[Line + 1] ?? "")) { if(Headings === Parsed) { Headings = [...Parsed]; } Headings.push(Heading); }
		}
		if(Headings !== Parsed) { Headings.sort((A, B) => A.position.start.line - B.position.start.line); }
		const Entry = Document;
		const Version = await (Entry.Version ??= version_of(Entry.Index.Source).catch(ErrorValue => { delete Entry.Version; throw ErrorValue; }));
		if(Signal?.aborted || Generation !== this.Generation) { return null; }
		this.Snapshot =
		{
			Path: ContextPath,
			Mode,
			Kind,
			Text: Bounded.Text,
			SelectedText: bound_text(SelectedText, 12000).Text,
			LineStart: Start,
			LineEnd: End,
			Heading: Start === null ? "" : heading_at(Headings, Start),
			Mapping,
			CapturedAt: new Date().toISOString(),
			Truncated: Bounded.Truncated || SelectedText.length > 12000,
			SelectedTruncated: SelectedText.length > 12000,
			ContextTruncated: Bounded.Truncated,
			Version,
			...(Selection ? { Selection } : {}),
			...(ReadingOffset !== undefined ? { ReadingOffset } : {}),
			...(Explanation ? { Explanation } : {}),
			FocusLine: FocusLine ?? Start ?? undefined
		};
		return this.Snapshot;
	}

	// A request from an old answer must not move the reader, replace a selection
	// or win a race with an explicit capture. The caller commits to a live draft.
	async draft_page(Path:string, Page:number, Version:string | undefined, Owner:Document):Promise<ContextSnapshot>
	{
		const File=this.App.vault.getFileByPath(safe_source_path(Path)), Generation=this.Generation;
		if(!File || File.path!==Path || File.extension.toLowerCase()!=="pdf") { throw Error("原 PDF 不在原位置，请重新选择"); }
		const {mtime,size}=File.stat;
		if(this.Suspended || this.PdfPending) { throw Error("请等待 PDF 操作结束后再附图"); }
		this.PdfPending++;
		try
		{
			const S=await this.Pdf.capture(File,[{Number:Page,Kind:"page",Version}],Owner,"当前位置","",false,undefined,false);
			if(Generation!==this.Generation || File.path!==Path || S.Path!==Path || Version && S.Version!==Version ||
				this.App.vault.getFileByPath(Path)!==File || File.stat.mtime!==mtime || File.stat.size!==size)
			{ throw Error("原 PDF 或选区已变化，请重新选择"); }
			return S;
		}
		finally { this.PdfPending--; }
	}

	async capture_pdf(File: TFile, Pages: (number | PdfCaptureRequest)[], OwnerDocument: Document, Kind: "选区" | "当前位置" = "当前位置", SelectedText = "", Truncated = false, Signal?: AbortSignal): Promise<ContextSnapshot | null>
	{
		return this.pdf_capture(() => this.Pdf.capture(File, Pages, OwnerDocument, Kind, SelectedText, Truncated, Signal), Signal, true);
	}

	async capture_pdf_target(File: TFile, Target: PdfTarget, OwnerDocument: Document, Signal?: AbortSignal, SelectedText?: string, Rotation?: number): Promise<ContextSnapshot | null>
	{
		return this.pdf_capture(() => this.Pdf.capture_target(File, Target, OwnerDocument, Signal, SelectedText, Rotation), Signal, false);
	}

	private async pdf_capture(Capture: () => Promise<ContextSnapshot>, Signal: AbortSignal | undefined, ClearOnFailure: boolean): Promise<ContextSnapshot | null>
	{
		if(Signal?.aborted) { return null; }
		if(this.Suspended) { throw new Error("PDF 缓存正在清除, 请稍后重新捕获"); }
		const Generation = ++this.Generation;
		this.PdfPending++;
		try
		{
			const Snapshot = await Capture();
			if(Signal?.aborted || Generation !== this.Generation) { return null; }
			this.Snapshot = Snapshot; return Snapshot;
		}
		catch(ErrorValue)
		{
			if(Generation !== this.Generation) { return null; }
			if(ClearOnFailure) { this.Snapshot = null; } throw ErrorValue;
		}
		finally { this.PdfPending--; }
	}

	close(): void
	{
		this.Generation++; this.Document = null; this.Spot.clear(); this.Pdf.close();
	}
	clear(): void { this.Generation++; this.Document = null; this.Snapshot = null; }
}
