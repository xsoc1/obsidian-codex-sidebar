import { Component, MarkdownRenderer, Modal, parseLinktext, resolveSubpath, type App, type TFile } from "obsidian";
import { markdown_blocks } from "./markdown-blocks";
import { locate_source, open_source, safe_source_path, type SourceReference } from "./sources";
import { accessible_name, error_text } from "./ui-helpers";
import { open_pdf_preview, render_pdf_page } from "./pdf/page-preview";
import type { MathLink } from "./interactive/math-references";

interface PreviewTarget
{
	File: TFile;
	Subpath?: string;
	Markdown?: string;
	Line?: number;
	LastLine?: number;
	Note?: string;
	PdfRange?: readonly Pick<SourceReference,"Version"|"Page"|"Region">[];
	Trail?: readonly MathLink[];
	Index?:number;
	Open: (PageIndex?: number) => Promise<unknown>;
}

export function bind_sidebar_links(Body: HTMLElement, ComponentValue: Component, Preview: SidebarLinkPreview, SourcePath: string, Unreliable = false,
	Verified?:ReadonlyMap<HTMLAnchorElement,()=>void>): void
{
	ComponentValue.registerDomEvent(Body, "click", Event =>
	{
		const Link = (Event.target as Element | null)?.closest?.<HTMLAnchorElement>("a");
		if(!Link || !Body.contains(Link) || ["external-link", "footnote-link", "footnote-backref"].some(Class => Link.classList.contains(Class))) { return; }
		const Destination = Link.dataset.href || Link.getAttribute("href") || "";
		if(!Destination || /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i.test(Destination)) { return; }
		// Keep Obsidian's modified-click navigation only when the original base is usable.
		if(SourcePath && !Unreliable && (Event.ctrlKey || Event.metaKey || Event.shiftKey || Event.altKey)) { return; }
		Event.preventDefault();
		Event.stopImmediatePropagation();
		const Open=Verified?.get(Link);
		if(Open) { Open(); return; }
		Preview.link(Destination, Link.classList.contains("internal-link") && !!Link.dataset.href, Unreliable ? "" : SourcePath, Link);
	}, { capture: true });
}

function link_parts(Destination: string, NativeLinktext: boolean): { path: string; subpath: string }
{
	const Parts = parseLinktext(Destination);
	// Obsidian supplies linktext in data-href; only a plain Markdown href needs URL decoding.
	if(NativeLinktext) { return Parts; }
	try { return { path: decodeURIComponent(Parts.path), subpath: decodeURIComponent(Parts.subpath) }; } catch { return Parts; }
}

export function preview_excerpt(Text: string, Line?: number, LastLine = Line): { Text: string; Limited: boolean }
{
	const Limit = 48_000;
	if(Line !== undefined)
	{
		// Preserve block syntax when an original range overlaps a formula or callout.
		const Blocks = markdown_blocks(Text).filter(B => B.LineEnd >= Line && B.LineStart <= (LastLine ?? Line));
		if(Blocks.length) { Text = Text.slice(Blocks[0].From, Blocks.at(-1)!.To); }
	}
	if(Text.length <= Limit) { return { Text, Limited: false }; }
	const End = markdown_blocks(Text.slice(0, Limit + 1)).filter(B => B.To <= Limit && B.Closed).at(-1)?.To ?? 0;
	return { Text: Text.slice(0, End), Limited: true };
}

export class SidebarLinkPreview
{
	private Active: Modal | null = null;
	private ReturnFocus: HTMLElement | undefined;
	constructor(private AppValue: App) {}

	close(): void { this.Active?.close(); }

	// An explicit click in the local index is navigation, not a read receipt.
	textbook(Path:string,Version:string,Page:number,Trigger:HTMLElement,Through=Page):void
	{
		this.show("教材条目",Trigger,async()=>{
			const File=this.AppValue.vault.getFileByPath(safe_source_path(Path));
			if(!File || File.extension.toLowerCase()!=="pdf" || !Version || !Number.isSafeInteger(Page) || Page<1) { throw Error("无法核对教材版本和页码"); }
			const Stamp=File.stat.mtime,Size=File.stat.size;
			if(!Number.isSafeInteger(Through) || Through<Page || Through>10000) { throw Error("教材范围无效"); }
			const PdfRange=Array.from({length:Through-Page+1},(_,I)=>({Page:Page+I,Version}));
			return {File,PdfRange,Open:(N=0)=>{
				if(this.AppValue.vault.getFileByPath(Path)!==File || File.stat.mtime!==Stamp || File.stat.size!==Size) { throw Error("教材已变化，请重新打开索引"); }
				return this.AppValue.workspace.openLinkText(Path+"#page="+PdfRange[N].Page,"",true);
			}};
		});
	}

	// This path receives only the caller's resolved sources. An arbitrary
	// number in prose can never extend a range or supply an extra file.
	trail(Items:readonly MathLink[], Index:number, Trigger:HTMLElement):void
	{
		if(Items.some(I=>I.Span))
		{
			Index=Items.slice(0,Index).reduce((N,I)=>N+(I.Span?.length??1),0);
			Items=Items.flatMap(I=>I.Span?.map(Ref=>({Label:I.Label,Ref}))??[I]);
		}
		const Ref=Items[Index]?.Ref;
		if(!Ref) { return; }
		this.show(Items[Index].Label,Trigger,async()=>{
			const Path=safe_source_path(Ref.CurrentPath??Ref.Path);
			const File=this.AppValue.vault.getFileByPath(Path);
			if(!File || !Ref.PathExact || !Ref.Version) { throw Error("找不到当时的原文，无法核对条目"); }
			if(Ref.Kind==="pdf")
			{
				const PdfRange=Items.map(I=>I.Ref);
				if(File.extension.toLowerCase()!=="pdf" || PdfRange.some(R=>!R.PathExact || R.Kind!=="pdf" || !R.Page ||
					R.Purpose!=="read" || (R.Host!=="desktop-read" && R.Host!=="client-snapshot") || R.Host!==Ref.Host || R.VersionKind!=="pdf-bytes" || R.Version!==Ref.Version ||
					R.Path!==Ref.Path || (R.CurrentPath??R.Path)!==Path)) { throw Error("无法核对依据页，未跳转"); }
				return {File,Trail:Items,Index,PdfRange,Open:(N=Index)=>open_source(this.AppValue,PdfRange[N])};
			}
			let Markdown:string|undefined;
			const Target=await locate_source(this.AppValue,Ref,Text=>{ Markdown=Text; });
			if(Target.Status!=="exact" || Target.Line===undefined || !Markdown || File.extension.toLowerCase()!=="md")
			{ throw Error("原文或版本已变化，无法按旧条目定位"); }
			return {File,Trail:Items,Index,Markdown,Line:Target.Line,
				LastLine:Ref.LineEnd??Target.Line+(Ref.Anchor?.split("\n").length??1)-1,Open:()=>open_source(this.AppValue,Ref)};
		});
	}

	link(Linktext: string, NativeLinktext: boolean, SourcePath: string, Trigger: HTMLElement): void
	{
		this.show(Trigger.textContent?.trim() || "链接预览", Trigger, async () =>
		{
			const { path: Path, subpath: Subpath } = link_parts(Linktext, NativeLinktext);
			let File: TFile | null;
			if(SourcePath)
			{
				File = Path ? this.AppValue.metadataCache.getFirstLinkpathDest(Path, SourcePath) : this.AppValue.vault.getFileByPath(SourcePath);
			}
			else
			{
				// No captured base: only an exact vault file path, not a relative or basename search.
				try { File = this.AppValue.vault.getFileByPath(safe_source_path(Path)); } catch { File = null; }
			}
			if(!File) { throw Error(SourcePath ? "当前库找不到链接指向的文件" : "没有可靠的链接基准, 请使用库内完整文件路径"); }
			const FilePath = safe_source_path(File.path);
			const Open = (Anchor = "") =>
			{
				if(this.AppValue.vault.getFileByPath(FilePath) !== File) { throw Error("文件已移动或不存在, 请关闭浮窗后重新核对链接"); }
				return this.AppValue.workspace.openLinkText(FilePath + Anchor, "", true);
			};
			let Markdown: string | undefined;
			if(File.extension.toLowerCase() === "md")
			{
				const Cache = this.AppValue.metadataCache.getFileCache(File), Text = await this.AppValue.vault.cachedRead(File);
				if(Subpath)
				{
					const Part = Cache && resolveSubpath(Cache, Subpath);
					if(!Part)
					{
						return { File, Note: "当前笔记找不到链接指定的位置", Open: () => Open() };
					}
					Markdown = Text.slice(Part.start.offset, Part.end?.offset ?? Text.length);
				}
				else { Markdown = Text.slice(Cache?.frontmatterPosition?.end.offset ?? 0).trimStart(); }
			}
			return { File, Subpath, Markdown, Open: () => Open(Subpath) };
		});
	}

	source(Ref: SourceReference, Trigger?: HTMLElement, Range?: readonly SourceReference[]): void
	{
		if(!Range && Ref.Kind==="pdf" && (Ref.Host==="desktop-read" || Ref.Host==="client-snapshot") && Ref.Purpose==="read" && Ref.Page &&
			Ref.PathExact && Ref.VersionKind==="pdf-bytes" && Ref.Version) { Range=[Ref]; }
		this.show("来源预览", Trigger, async () =>
		{
			if(Range)
			{
				// Use only the exact host receipts selected by bind_pdf_pages. Verify
				// the bytes we actually render, and resolve again on "open original".
				const Path = safe_source_path(Ref.CurrentPath ?? Ref.Path);
				const File = this.AppValue.vault.getFileByPath(Path);
				if(!File || File.extension.toLowerCase() !== "pdf" || !Ref.Version || !Ref.Page || Range[0] !== Ref ||
					Range.some((R,I) => R.Kind !== "pdf" || R.Purpose !== "read" || R.Host!==Ref.Host || (R.Host !== "desktop-read" && R.Host!=="client-snapshot") || !R.PathExact ||
						R.VersionKind !== "pdf-bytes" || R.Version !== Ref.Version || (R.CurrentPath ?? R.Path) !== Path || R.Page !== Ref.Page!+I))
				{ throw Error("无法核对连续页的来源"); }
				return { File, PdfRange:Range, Open:(Index=0)=>open_source(this.AppValue,Range[Index]) };
			}
			let Markdown: string | undefined;
			const Target = await locate_source(this.AppValue, Ref, Text => { Markdown = Text; });
			const File = this.AppValue.vault.getFileByPath(Target.Path);
			if(!File) { throw Error("当前库找不到原来源文件"); }
			const Subpath = Target.Page ? `#page=${Target.Page}` : undefined;
			const Note = Target.Status === "exact" ? (Target.Page ? `PDF 第 ${Target.Page} 页` : "") : Target.Message;
			return { File, Markdown, Line: Target.Line, LastLine: Target.Status === "exact" ? Ref.LineEnd ?? undefined : undefined, Subpath, Note, Open: () => open_source(this.AppValue, Ref) };
		});
	}

	private show(Title: string, Trigger: HTMLElement | undefined, Load: () => Promise<PreviewTarget>): void
	{
		const ReturnFocus = Trigger?.closest(".codex-link-preview") ? this.ReturnFocus : Trigger;
		this.close();
		const Dialog = new Modal(this.AppValue), Render = new Component(), Abort = new AbortController();
		this.Active = Dialog;
		this.ReturnFocus = ReturnFocus;
		let OpenedOriginal = false;
		Dialog.modalEl.addClass("codex-link-preview");
		Dialog.setTitle(Title);
		Dialog.shouldRestoreSelection = false;
		Dialog.onOpen = async () =>
		{
			Render.load();
			const Root = Dialog.contentEl;
			const Detail = Root.createDiv({ cls: "codex-link-preview-path" });
			const Body = Root.createDiv({ cls: "codex-link-preview-body markdown-rendered", attr: { tabindex: "0", "aria-label": "链接内容" } });
			const Status = Root.createDiv({ cls: "codex-link-preview-status", text: "正在读取…", attr: { role: "status" } });
			const Footer = Root.createDiv({ cls: "codex-link-preview-footer" });
			const Close = Footer.createEl("button", { text: "关闭", attr: { type: "button" } });
			Close.addEventListener("click", () => Dialog.close());
			try
			{
				const Target = await Load();
				if(this.Active !== Dialog) { return; }
				const { File, Subpath } = Target, Type = File.extension.toLowerCase();
				Dialog.setTitle(File.basename);
				Detail.setText(File.path);
				let PageIndex = Target.Index??0;
				const Open = Footer.createEl("button", { text: "打开原文", cls: "mod-cta", attr: { type: "button" } });
				Open.addEventListener("click", async () =>
				{
					Open.disabled = true;
					try { await Target.Open(PageIndex); OpenedOriginal = true; if(this.Active === Dialog) { Dialog.close(); } }
					catch(ErrorValue) { if(this.Active === Dialog) { Status.setText(error_text(ErrorValue)); Open.disabled = false; } }
				});
				Status.setText(Target.Note ?? "");
				const Trail=Target.Trail;
				let Selector:HTMLSelectElement|undefined;
				if(Trail && Trail.length>1)
				{
					const Bar=Dialog.contentEl.ownerDocument.createElement("div");
					Bar.className="codex-math-trail";
					Body.before(Bar);
					const Prev=Bar.createEl("button",{cls:"codex-math-prev",attr:{type:"button"}});
					accessible_name(Prev,"上一项");
					const List=Bar.createEl("select");
					accessible_name(List,"推导依据，从依据到应用");
					const Next=Bar.createEl("button",{cls:"codex-math-next",attr:{type:"button"}});
					accessible_name(Next,"下一项");
					for(const Item of Trail)
					{
						List.createEl("option",{text:Item.Label+(Item.Ref.Page?" · 第 "+Item.Ref.Page+" 页":"")});
					}
					List.selectedIndex=PageIndex;
					const Sync=()=>{ Prev.disabled=List.selectedIndex<=0; Next.disabled=List.selectedIndex===Trail.length-1; };
					Prev.addEventListener("click",()=>{ List.selectedIndex--; List.dispatchEvent(new Event("change")); });
					Next.addEventListener("click",()=>{ List.selectedIndex++; List.dispatchEvent(new Event("change")); });
					List.addEventListener("change",()=>{
						Sync();
						if(!Target.PdfRange && Trigger && this.Active===Dialog) { this.trail(Trail,List.selectedIndex,Trigger); }
					});
					Sync();
					Selector=List;
				}
				else if(Trail) { Dialog.setTitle(Trail[0].Label); }
				if(Target.Markdown !== undefined && Type === "md")
				{
					const Excerpt = preview_excerpt(Target.Markdown, Target.Line, Target.LastLine);
					if(Excerpt.Text.trim()) { await MarkdownRenderer.render(this.AppValue, Excerpt.Text, Body, File.path, Render); }
					else { Body.setText(Excerpt.Limited ? "此段较长, 请打开原文阅读" : "此处没有正文"); }
					if(this.Active !== Dialog) { return; }
					if(Excerpt.Limited) { Status.setText([Target.Note, "仅预览开头"].filter(Boolean).join(" · ")); }
					bind_sidebar_links(Body, Render, this, File.path);
				}
				else if(Target.PdfRange)
				{
					const Pages = Target.PdfRange;
					Detail.addClass("codex-preview-range");
					const Picker = Selector ?? Detail.createEl("label", { text: "预览 " }).createEl("select");
					if(!Selector) { for(const Ref of Pages) { Picker.createEl("option", { text: `第 ${Ref.Page} 页` }); } }
					if(Pages.length===1) { Picker.parentElement!.hidden=true; }
					Picker.disabled = Open.disabled = true;
					Status.setText("正在核对 PDF 版本…");
					const Pdf = await open_pdf_preview(this.AppValue, File, Abort.signal, Pages[0].Version);
					if(this.Active !== Dialog) { return; }
					const Canvas = Body.createEl("canvas", { cls: "codex-link-preview-pdf", attr: { role: "img" } });
					const Mode=Pages.some(R=>R.Region) ? Detail.createEl("button",{text:"查看整页",attr:{type:"button"}}) : undefined;
					let Whole=false;
					let Drawing = false;
					const Draw = async () =>
					{
						const Index = Picker.selectedIndex, Page = Pages[Index]?.Page;
						if(Drawing || !Page || this.Active !== Dialog) { return; }
						if(Mode) { Mode.hidden=!Pages[Index].Region; Mode.disabled=true; Mode.setText(Whole?"查看局部":"查看整页"); }
						const Crop=Whole?undefined:Pages[Index].Region;
						Drawing = Open.disabled = true;
						// Keep the previous canvas footprint while paging, without
						// showing a page under another page's selected label.
						Canvas.style.visibility = "hidden";
						Body.setAttribute("aria-busy", "true");
						try
						{
							await Pdf.draw(Page, Canvas, Crop);
							if(this.Active !== Dialog || Picker.selectedIndex !== Index) { return; }
							PageIndex = Index;
							Canvas.setAttribute("aria-label", `PDF 第 ${Page} 页`+(Crop?" · 局部图":""));
							Canvas.style.visibility = "";
							Open.disabled = false;
							Body.scrollTop = 0;
							Status.setText([Pages.length===1 ? "PDF 第 "+Page+" 页" : "", Crop?"提问时的局部图":Pages[Index].Region?"原文整页":""].filter(Boolean).join(" · "));
						}
						catch(E) { if(this.Active === Dialog) { Status.setText(error_text(E)); } }
						finally
						{
							Drawing = false;
							if(Picker.selectedIndex !== Index) { void Draw(); }
							else { Body.removeAttribute("aria-busy"); if(Mode) { Mode.disabled=false; } }
						}
					};
					Picker.disabled = false;
					Picker.addEventListener("change",()=>{ Whole=false; void Draw(); });
					Mode?.addEventListener("click",()=>{ Whole=!Whole; void Draw(); });
					await Draw();
				}
				else if(Type === "pdf")
				{
					const Value = /(?:^#|&)page=([^&]*)/.exec(Subpath ?? ""), Page = Value ? Number(Value[1]) : 1;
					if(Value && !/^\d+$/.test(Value[1])) { throw Error("PDF 链接页码无效"); }
					Status.setText(`正在绘制 PDF 第 ${Page} 页…`);
					const Canvas = Body.createEl("canvas", { cls: "codex-link-preview-pdf", attr: { role: "img", "aria-label": `PDF 第 ${Page} 页` } });
					Canvas.hidden = true;
					await render_pdf_page(this.AppValue, File, Page, Canvas, Abort.signal);
					if(this.Active === Dialog) { Canvas.hidden = false; Status.setText(Target.Note || `PDF 第 ${Page} 页`); }
				}
				else if(/^(?:png|jpe?g|gif|webp|avif|bmp|svg)$/.test(Type))
				{
					const Image = Body.createEl("img", { attr: { src: this.AppValue.vault.getResourcePath(File), alt: File.basename } });
					Render.registerDomEvent(Image, "error", () => Status.setText("图片暂时无法预览, 请打开原文"));
				}
				else { Body.setText("此处无法预览, 请打开原文阅读"); }
			}
			catch(ErrorValue)
			{
				if(this.Active === Dialog) { Body.empty(); Body.setText(error_text(ErrorValue)); Status.setText(""); }
			}
		};
		Dialog.onClose = () =>
		{
			if(this.Active === Dialog) { this.Active = null; this.ReturnFocus = undefined; }
			Abort.abort();
			Render.unload();
			Dialog.contentEl.empty();
			if(!OpenedOriginal && ReturnFocus?.isConnected)
			{
				queueMicrotask(() => { if(!this.Active && ReturnFocus.isConnected) { ReturnFocus.focus({ preventScroll: true }); } });
			}
		};
		Dialog.open();
	}
}
