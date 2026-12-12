import { test } from "node:test";
import assert from "node:assert/strict";
import { capture_fixture } from "./fixtures/context-capture";
import { build_prompt, client_instructions, snapshot_instructions } from "../src/prompt";
import { history_field } from "../src/history-reader";
import { answer_sources } from "../src/sources";
import { message_pdf_refs } from "../src/pdf/inputs";
import { position_label } from "../src/reading-position";

test("live preview follows a visible insertion point, then the viewport when reading away from it", () =>
{
	const F = capture_fixture(), View = F.View as any;
	F.set("# not-sent\n\nπ 😀\nlast"); F.select(2, true);
	F.Capture.LastView = View;
	let Top = 80;
	Object.assign(View.editor, {
		cm: { scrollDOM: { getBoundingClientRect: () => ({ top: 20, bottom: 220, height: 200 }) },
			coordsAtPos: () => ({ top: Top, bottom: Top + 20 }), documentTop: -50,
			lineBlockAtHeight: (Y: number) => { assert.equal(Y, 170); return { from: 17 }; } },
		offsetToPos: () => ({ line: 3, ch: 0 })
	});
	const Cursor = F.Capture.reading_position();
	assert.equal(Cursor.LineStart, 2); assert.equal(Cursor.ReadingOffset, 12);
	Top = -110;
	const At = F.Capture.reading_position();
	assert.equal(At.LineStart, 3); assert.equal(At.ReadingOffset, 17);
	assert.deepEqual(F.Counts, { reads: 0, versions: 0 });
	assert.doesNotMatch(JSON.stringify(At), /not-sent|π|last|Version|Explanation/);
	assert.deepEqual(answer_sources([], { Role: "user", Id: "u", Context: At }), []);
	assert.equal(history_field({ Id:"u", Role:"user", Text:"?", Context: At }, "source"), undefined);
	assert.equal(F.Capture.Snapshot, null);
	View.file.path = ".private/hidden.md"; assert.equal(F.Capture.reading_position(), null);
	View.file.path = "visible.md"; View.containerEl.isConnected = false; assert.equal(F.Capture.reading_position(), null);
});

test("reading mode locates the central host block without opening an embedded file or sending any source", () =>
{
	const F = capture_fixture(), View = F.View as any, Nodes: any[] = [];
	View.getMode = () => "preview";
	const Root = View.containerEl; Root.querySelector = () => null; Root.querySelectorAll = () => Nodes;
	Root.getBoundingClientRect = () => ({ top: 100, bottom: 500 });
	for(const [Path, Y, Line] of [["Embed.md", 260, 99], ["Synthetic.md", 120, 5], ["Synthetic.md", 260, 13]] as const)
	{
		const Element = { dataset: {}, getBoundingClientRect: () => ({ top: Y, bottom: Y + 120, height: 120 }) };
		Nodes.push(Element);
		F.Capture.register_block(Element, { sourcePath: Path, getSectionInfo: () => ({ lineStart: Line, lineEnd: Line + 3, text: "not-sent" }) });
	}
	View.editor = undefined;
	F.Capture.LastView = View;
	const At = F.Capture.reading_position(), Prompt = build_prompt("这里呢？", At);
	assert.equal(position_label(At), "Synthetic.md · 第 14–17 行 · 仅位置");
	assert.match(Prompt, /"line_start":14,"line_end":17/);
	assert.doesNotMatch(Prompt, /Embed|not-sent|obsidian_source|标题/);
	assert.equal(F.Counts.reads, 0);
	Nodes.length = 0; View.previewMode = { getScroll: () => 29.7 };
	assert.equal(F.Capture.reading_position().LineStart, 29);
});

test("a PDF locator follows the most visible physical page with zero PDF loads, images or false sources", () =>
{
	const F = capture_fixture();
	let Page = 5, Loads = 0;
	const Root = { isConnected: true, ownerDocument: {}, querySelector: () => null,
		getBoundingClientRect: () => ({ left: 0, right: 500, top: 0, bottom: 400 }),
		querySelectorAll: () => [0, 1].map(I => ({ dataset: { pageNumber: String(Page + I) }, getBoundingClientRect: () => ({ left: 0, right: 500, top: I ? 80 : -320, bottom: I ? 480 : 80 }) })) };
	F.Capture.Pdf.capture = () => { Loads++; };
	F.Capture.LastView = { getViewType: () => "pdf", file: { path: "example.pdf", extension: "pdf" }, containerEl: Root };
	const At = F.Capture.reading_position();
	Page = 40; assert.equal(F.Capture.reading_position().ReadingPage, 41);
	assert.equal(At.ReadingPage, 6); assert.equal(Loads, 0);
	assert.match(build_prompt("这个图？", At), /"pdf_page":6/);
	assert.equal(position_label(At), "example.pdf · PDF 第 6 页 · 仅位置");
	assert.deepEqual(message_pdf_refs({ Id:"user", Role:"user", Text:"?", Context:At }), []);
	assert.deepEqual(answer_sources([], { Id:"u", Role:"user", Context:At }), []);
	Root.querySelectorAll = () => [];
	assert.equal(F.Capture.reading_position().ReadingPage, undefined);
});

test("the read decision respects provider capabilities and excludes stale body fields", () =>
{
	const F = capture_fixture();
	F.set("not-sent"); F.Capture.LastView = F.View;
	const Prompt = build_prompt("你好", { ...F.Capture.reading_position(), Heading:"not-sent", Text:"not-sent" });
	assert.match(Prompt, /不依赖就直接回答/);
	assert.doesNotMatch(Prompt, /not-sent|obsidian_cli_read/);
	assert.match(client_instructions("", null), /offset_utf16/);
	const Snapshot = snapshot_instructions("", "");
	assert.doesNotMatch(Snapshot, /obsidian_cli_read/);
	assert.match(Snapshot, /未提供 Obsidian 读库/);
});
