import type { App, TFile, MarkdownPostProcessorContext, MarkdownView } from "obsidian";
import type { EditorView } from "@codemirror/view";
import type { SourceReference } from "../sources";
import { safe_source_path } from "../safe-source-path";
import { version_of } from "../edit/document";

export async function current_read_text(AppValue: App, File: TFile, Path: string): Promise<string | undefined>
{
	const Editors = AppValue.workspace?.getLeavesOfType("markdown").map(Leaf => Leaf.view as unknown as { file?: { path: string }; getViewData?: () => string }).filter(View => View.file?.path === Path && typeof View.getViewData === "function") ?? [];
	const OpenText = Editors.map(View => View.getViewData!()), Distinct = [...new Set(OpenText)];
	return Distinct.length > 1 ? undefined : Distinct[0] ?? await AppValue.vault.cachedRead(File);
}

// The CLI versions stdout, including any final line terminator. Reconstruct only a byte-equivalent text.
export async function verified_output(Text: string, R: SourceReference): Promise<string | undefined>
{
	if(R.Kind !== "tool-read" || !R.PathExact || R.VersionKind !== "cli-output" || !R.Version || !R.Range) { return; }
	for(const End of ["", "\n", "\r\n"])
	{
		if(Text.length + End.length === R.Range.Total && await version_of(Text + End) === R.Version) { return Text + End; }
	}
}

// Legacy bridges kept only a prefix. Recheck on explicit demand; no RPC, disk writes or inferred filenames.
export async function recheck_read(AppValue: App, Refs: readonly SourceReference[], Path: string, Quote: string): Promise<SourceReference | undefined>
{
	const Pages = Refs.filter(R => R.Kind === "tool-read" && R.PathExact && R.Path === Path && R.Range && R.Version && !R.Id.startsWith("read-quote-"));
	if(!Pages.length || !Quote.trim() || Quote.length > 512 || new Set(Pages.map(R => JSON.stringify([R.CurrentPath ?? R.Path,R.Host,R.Version]))).size !== 1) { return; }
	const File = AppValue.vault.getFileByPath(safe_source_path(Pages[0].CurrentPath ?? Path));
	if(!File || File.extension.toLowerCase() !== "md" || File.stat.size > 8 * 1024 * 1024) { return; }
	const Current = await current_read_text(AppValue, File, Pages[0].CurrentPath ?? Path);
	const Text = Current !== undefined && await verified_output(Current, Pages[0]);
	if(!Text) { return; }
	let Match: SourceReference | undefined;
	for(const Ref of Pages)
	{
		const Range = Ref.Range!;
		if(Range.Total !== Text.length || !Ref.Anchor || !Text.startsWith(Ref.Anchor, Range.From)) { return; }
		const Page = Text.slice(Range.From,Range.To);
		const At = Page.indexOf(Quote);
		if(At < 0) { continue; }
		const From = At + Range.From;
		if(At !== Page.lastIndexOf(Quote) || Match && Match.Range?.From !== From) { return; }
		Match = { ...Ref, Anchor: Quote, Range: { From, To: From + Quote.length, Total: Text.length }, Truncated: true };
	}
	return Match;
}

export function flash_source(View: MarkdownView, Path: string, Line: number, Blocks: WeakMap<Element, MarkdownPostProcessorContext>)
{
	const Win = View.containerEl.ownerDocument.defaultView;
	if(!Win) { return; }
	let Retries = 12;
	const Show = () =>
	{
		if(!View.containerEl.isConnected || View.file?.path !== Path) { return; }
		let E: HTMLElement | null = null;
		if(View.getMode() === "preview")
		{
			for(const N of View.containerEl.querySelectorAll<HTMLElement>("[data-codex-source]"))
			{
				const C = Blocks.get(N), S = C?.sourcePath === Path && C.getSectionInfo(N);
				if(S && S.lineStart <= Line && S.lineEnd >= Line) { E = N; break; }
			}
		}
		else
		{
			const CM = (View.editor as { cm?: EditorView }).cm;
			if(CM && Line < CM.state.doc.lines)
			{
				const Node = CM.domAtPos(CM.state.doc.line(Line + 1).from).node;
				E = (Node.nodeType === 1 ? Node as HTMLElement : Node.parentElement)?.closest<HTMLElement>(".cm-line") ?? null;
			}
		}
		if(!E) { if(Retries-- > 0) { Win.requestAnimationFrame(Show); } return; }
		E.animate?.([{ backgroundColor:"var(--text-highlight-bg)", offset:0 }, { backgroundColor:"var(--text-highlight-bg)", offset:0.7 }, { backgroundColor:"transparent" }], { duration:1900 });
	};
	Win.requestAnimationFrame(Show);
}
