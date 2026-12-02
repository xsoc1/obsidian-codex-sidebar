import { test } from "node:test";
import assert from "node:assert/strict";
import { type ContextSnapshot, DefaultInstructions, V028DefaultInstructions, ManagedInstructions, migrate_instructions, snapshot_instructions } from "../src/prompt";
import { source_reference } from "../src/sources";
import { proof_blocks, proof_source, unique_proof_block, validate_basis } from "../src/interactive/proof-basis";
import { validate_walkthrough } from "../src/interactive/structures";

const A = "甲题：函数在闭区间上连续，在开区间内可微。", B = "乙题：函数在开区间内可微。";
function captured(Text: string, SelectedText = Text): ContextSnapshot
{
	return { Path: "original.md", Mode: "编辑", Kind: "选区", Text, SelectedText, Mapping: "源文本", Selection: { From: Text.indexOf(SelectedText), To: Text.indexOf(SelectedText) + SelectedText.length }, LineStart: 0, LineEnd: 2, Heading: "", Version: "fixture", CapturedAt: "then", Truncated: false };
}
test("a proof condition cannot borrow the adjacent question, background, ambiguous selection or image", () =>
{
	const Both = A + "\n\n" + B, C = captured(Both, B), Refs = source_reference(C);
	assert.equal(proof_source("闭区间上连续", C, Refs), undefined);
	assert.equal(proof_source(B, C, Refs)?.LineStart, 2);
	const CA = captured(Both, A); assert.equal(proof_source("闭区间上连续", CA, source_reference(CA))?.Anchor, "闭区间上连续");
	assert.equal(proof_source(A, captured(Both), source_reference(captured(Both))), undefined);
	assert.equal(proof_source(B, { ...C, Mapping: "PDF页图" }, Refs), undefined);
	assert.equal(proof_source(B, C, Refs.map(R => ({ ...R, CapturedAt: "other" }))), undefined);
});
test("only actual local steps may carry evidence; a missing condition needs no invented locator", () =>
{
	const S = { id: "s", symbol: "中值定理", meaning: "检查端点" }, W = { id: "w", title: "中值定理", steps: [S] };
	const Item = { step: "s", at: "由中值定理。", needs: [{ condition: "闭区间连续" }] };
	assert.deepEqual(validate_walkthrough(W), W);
	assert.deepEqual(validate_walkthrough({ ...W, basis: [Item] }).basis, [Item]);
	for(const Invalid of [[Item, Item], [{ ...Item, step: "other" }], [{ ...Item, needs: [{ condition: "x", sourceQuote: "给出", earlierQuote: "推得" }] }], [{ ...Item, needs: [{ condition: "<script>x</script>" }] }], [{ ...Item, needs: [{ condition: "x", path: "other.md" }] }]])
	{ assert.throws(() => validate_basis(Invalid, [S])); }
});
test("body anchors cannot match their own component JSON, code examples, or repeated proof sentences", () =>
{
	const Prefix = "设函数连续。\n\n于是结论成立。\n\n于是结论成立。\n\n```text\n示例文字\n```\n\n";
	const Text = Prefix + '```codex-ui\n{"at":"设函数连续。","x":"只在数据中"}\n```';
	const Blocks = proof_blocks(Text, Prefix.length, Text.length);
	assert.equal(unique_proof_block(Blocks, "设函数连续。")?.From, 0);
	for(const Q of ["于是结论成立。", "只在数据中", "示例文字"]) { assert.equal(unique_proof_block(Blocks, Q), undefined); }
});
test("beta.28 exact prompt migration and provider suffix retain one proof contract", () =>
{
	assert.equal(migrate_instructions(V028DefaultInstructions), DefaultInstructions);
	const Custom = "按我的写法", Prefix = DefaultInstructions.length - ManagedInstructions.length - 2;
	const Next = snapshot_instructions(Custom + V028DefaultInstructions.slice(Prefix), "");
	assert.ok(Next.includes(Custom)); assert.equal(Next.split("可选交互答案 (codex-ui v1)").length, 2);
	assert.ok(Next.includes("sourceQuote")); assert.equal(migrate_instructions(Custom), Custom);
});
