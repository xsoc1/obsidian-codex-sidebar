import { buildSync } from "esbuild";
import { webcrypto } from "node:crypto";
import assert from "node:assert/strict";

export function capture_fixture()
{
	const Code = buildSync({ entryPoints: ["src/context.ts"], bundle: true, platform: "browser", format: "cjs", write: false, external: ["obsidian"] }).outputFiles[0].text;
	class MarkdownView {}
	const Module = { exports: {} as any }, Counts = { reads: 0, versions: 0 };
	const Crypto = { subtle: { digest: (...Args: Parameters<typeof webcrypto.subtle.digest>) => { Counts.versions++; return webcrypto.subtle.digest(...Args); } } };
	new Function("module", "exports", "require", "crypto", Code)(Module, Module.exports, () => ({ MarkdownView }), Crypto);
	const File = { path: "Synthetic.md", extension: "md" }, View = new MarkdownView();
	let Source = "", Lines: string[] = [], Offsets: number[] = [], Line = 0, Empty = false;
	const Cursor = (Side: string) => ({ line: Line, ch: Side === "to" && !Empty ? Lines[Line].length : 0 });
	const App = { vault: { getName: () => "fixture", getFileByPath: () => File }, metadataCache: { getFileCache: () => ({ headings: [] }) } };
	Object.assign(View, { file: File, containerEl: { isConnected: true }, getViewType: () => "markdown", getViewData: () => { Counts.reads++; return Source; }, getMode: () => "source", editor: { getSelection: () => Empty ? "" : Lines[Line], getCursor: Cursor, posToOffset: (P: { line: number; ch: number }) => Offsets[P.line] + P.ch } });
	const Capture = new Module.exports.ContextCapture(App, {});
	return { Capture, View, File, Counts, set(Text: string) { Source = Text; Lines = Text.split("\n"); let Offset = 0; Offsets = Lines.map(L => { const N = Offset; Offset += L.length + 1; return N; }); }, select(N: number, IsEmpty = false) { Line = N; Empty = IsEmpty; }, async run(Kind: "选区" | "当前位置" = "选区") { return Capture.capture(Kind, View); } };
}
export async function benchmark_capture()
{
	const Fixture = capture_fixture(), Paragraphs = 900, Source = Array.from({length: Paragraphs}, (_, I) => ["## 推导 " + I, "", "> [!note] 条件", "> 取有限区间。", "", "$$", "u_{" + I + "}(t)=a+bt", "$$", "", "在端点处取值并比较系数。", ""].join("\n")).join("\n");
	Fixture.set(Source);
	const Series: number[] = [];
	for(let I = 0; I < 41; I++) { const Line = ((I * 239) % Paragraphs) * 11 + 6; Fixture.select(Line); const Start = performance.now(); const S = await Fixture.run(I % 2 ? "选区" : "当前位置"); Series.push(performance.now() - Start); assert.ok(S.Explanation.Text.includes("u_{" + ((I * 239) % Paragraphs) + "}")); }
	const Cold = Series.shift()!; Series.sort((A,B) => A-B);
	console.log(JSON.stringify({lines: Source.split("\n").length, captures: 41, firstMs: +Cold.toFixed(2), medianMs: +Series[19].toFixed(2), p95Ms: +Series[37].toFixed(2), versionCalculations: Fixture.Counts.versions}));
}
