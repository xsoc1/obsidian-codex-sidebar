import { test } from "node:test";
import assert from "node:assert/strict";
import { capture_fixture } from "./fixtures/context-capture";

test("empty editor selection never materializes the document or displaces the last snapshot", async () =>
{
	const F = capture_fixture(); F.set("# 标题\n\n一个结论"); F.select(2);
	const Saved = await F.run(); F.select(2, true);
	assert.equal(await F.run(), null); assert.equal(F.Capture.Snapshot, Saved);
	assert.equal(F.Counts.reads, 1);
});

test("moving a selection reuses the document version but always reads current unsaved text", async () =>
{
	const F = capture_fixture(); F.set("# 甲\r\n\r\n第一行\r\n第二行"); F.select(2);
	const A = await F.run(); F.select(3); const B = await F.run();
	assert.equal(B.Version, A.Version); assert.equal(F.Counts.versions, 1); assert.equal(B.Heading, "甲"); assert.equal(B.SelectedText, "第二行"); assert.equal(B.LineStart, 3);
	F.set("# 乙\r\n\r\n第一行\r\n第三行"); const C = await F.run();
	assert.notEqual(B.Version, C.Version); assert.equal(C.Heading, "乙"); assert.equal(C.Text, "第三行"); assert.equal(B.Text, "第二行");
});
import { context_window, index_markdown } from "../src/markdown-blocks";

test("indexed windows preserve legacy offsets, missing spans and structure at every boundary", () =>
{
	for(const Source of ["", "\n", "# A\r\n\r\n> [!note] $a$\r\n\r\n$$\r\n甲😀\r\n$$\r\n", "前一段\n\n$$\nx=1\n"])
	{
		const Index = index_markdown(Source);
		for(let From = 0; From <= Source.length; From++)
		{
			for(const Budget of [3, 24000])
			{
				const To = Math.min(Source.length, From + 2);
				assert.deepEqual(context_window(Index, From, To, Budget), context_window(Source, From, To, Budget));
			}
		}
	}
});

test("reading selection measures only intersecting sections and preserves the mapped Markdown", async () =>
{
	const F = capture_fixture(); F.set("# 原文\n\n公式 $x$");
	let Rects = 0; const Nodes = Array.from({length: 12}, () => ({ dataset: {}, getBoundingClientRect: () => { Rects++; return {height: 12}; } }));
	const Range = { collapsed: false, commonAncestorContainer: Nodes[6], intersectsNode: (N: unknown) => N === Nodes[6] };
	const Container = { isConnected: true, contains: () => true, querySelector: () => null, querySelectorAll: () => Nodes, ownerDocument: { defaultView: {getSelection: () => ({ rangeCount: 1, getRangeAt: () => Range, toString: () => "x" })} } };
	Object.assign(F.View, {containerEl: Container, getMode: () => "preview"});
	F.Capture.register_block(Nodes[6], {sourcePath: F.File.path, getSectionInfo: () => ({lineStart: 2, lineEnd: 2})});
	const S = await F.run(); assert.equal(Rects, 1); assert.equal(S.Text, "公式 $x$"); assert.equal(S.SelectedText, "x"); assert.equal(S.Mapping, "源块");
});

test("two simultaneous captures share the revision but only the latest selection is published", async () =>
{
	const F = capture_fixture(); F.set("# a\n\nfirst\nlast"); F.select(2); const Pending = F.run(); F.select(3);
	const [First, Latest] = await Promise.all([Pending, F.run()]); assert.equal(First, null); assert.equal(Latest.Text, "last"); assert.equal(F.Counts.versions, 1);
	F.Capture.clear(); await F.run(); assert.equal(F.Counts.versions, 2);
	F.File.path = "Other.md"; assert.equal((await F.run()).Path, "Other.md"); assert.equal(F.Counts.versions, 3);
});

test("focus loss during version lookup does not cancel the last non-empty selection", async () => {
 const f=capture_fixture(); f.set("原文\n\n选择这句"); f.select(2);
 const selected=f.run(); f.select(2,true); assert.equal(await f.run(),null);
 const s=await selected; assert.equal(s?.SelectedText,"选择这句");assert.equal(f.Capture.Snapshot,s);
});

test("auto edit follows the visible live-preview block instead of an offscreen caret in a long paragraph",async()=>{
 const f=capture_fixture(),view=f.View as any, lines=Array.from({length:4100},(_,i)=>"第"+i+"行：原文");
 f.set(lines.join("\n"));f.select(0,true);
 const line=3271, offset=lines.slice(0,line).join("\n").length+1;
 view.editor.cm={scrollDOM:{getBoundingClientRect:()=>({top:0,bottom:360,height:360})},documentTop:-9000,
  coordsAtPos:()=>null,lineBlockAtHeight:()=>({from:offset})};
 view.editor.offsetToPos=()=>({line,ch:0});
 const found=await f.Capture.capture("当前位置",view,undefined,true);
 assert.equal(found.LineStart,line);assert.equal(found.Text,lines[line]);assert.equal(found.ReadingOffset,offset);
 assert.equal(found.Truncated,false);
});
test("reading-mode edit starts from a mapped central block, not the whole viewport or a scroll estimate",async()=>{
 const f=capture_fixture(),view=f.View as any;
 f.set("第一处\n\n中间\n\n下面");
 view.getMode=()=>"preview";view.previewMode={getScroll:()=>2};view.editor=undefined;
 const sections=[0,2,4].map((line,i)=>{
  const element={dataset:{},getBoundingClientRect:()=>({height:100,top:i*100,bottom:i*100+100})};
  f.Capture.register_block(element,{sourcePath:f.File.path,getSectionInfo:()=>({lineStart:line,lineEnd:line})});
  return element;
 });
 view.containerEl={isConnected:true,querySelector:()=>null,querySelectorAll:()=>sections,getBoundingClientRect:()=>({top:0,bottom:300})};
 const found=await f.Capture.capture("当前位置",view,undefined,true);
 assert.equal(found.LineStart,2);assert.equal(found.Text,"中间");assert.equal(found.Mapping,"源块");
 sections.length=0;
 assert.equal(await f.Capture.capture("当前位置",view,undefined,true),null);
});

test("an empty caret line preserves the insertion point between its neighbours", async () =>
{
	const F = capture_fixture();
	F.set("无关\n\n上文\n\n下文\n\n其他"); F.select(3, true);
	const Found = await F.Capture.capture("当前位置", F.View, undefined, true);
	assert.equal(Found.Text, "上文\n\n下文");
	assert.equal(Found.FocusLine, 3);
	assert.equal(Found.ReadingOffset, "无关\n\n上文\n".length);
});
