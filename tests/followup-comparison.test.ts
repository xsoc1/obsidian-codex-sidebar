import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatMessage } from "../src/history";
import { answer_quote } from "../src/quote";
import { compare_followup, comparison_quote } from "../src/followup-comparison";

const Middle = "由三角不等式得到第一个估计。";
const Before = "设定范数。\n\n" + Middle + "\n\n因此连续。";
const After = "设定范数和距离。\n\n" + Middle + "\n\n交换两个向量，合并两式，因此连续。";
const Title = "## 二、整合后的完整说明";
const full = (Body: string) => "先答疑：这里用到了交换对称性。\n\n" + Title + "\n\n" + Body;

function example(Old = Before, New = After)
{
	const Parent: ChatMessage = { Id: "a", Role: "assistant", TurnId: "first", Text: Old, Phase: "final_answer", CompletionStatus: "completed" };
	const Quote = answer_quote("s", Parent.Id, Middle, Old, "completed", { SourcePath: "frozen/parent.md" });
	const User: ChatMessage = { Id: "u", Role: "user", TurnId: "second", Text: "为什么可以交换？", Quote };
	const Reply: ChatMessage = { Id: "b", Role: "assistant", TurnId: User.TurnId, Text: full(New), Phase: "final_answer", CompletionStatus: "completed" };
	const Session = { Id: "s", ParentId: undefined as string | undefined, Messages: [Parent, User, Reply] };
	const Plan = () => compare_followup(Session, [], Reply, true);
	return { Parent, User, Reply, Quote, Session, Plan };
}

test("keeps separate changed ends around a folded exact middle; compares only integrated prose", () =>
{
	const F = example(), Saved = JSON.stringify(F.Session);
	assert.deepEqual(F.Plan()?.Runs, [
		{ Kind: "change", Before: "设定范数。", After: "设定范数和距离。" },
		{ Kind: "same", Count: 1, Text: Middle },
		{ Kind: "change", Before: "因此连续。", After: "交换两个向量，合并两式，因此连续。" }
	]);
	assert.equal(F.Plan()?.Current, F.Reply.Text); assert.equal(F.Plan()?.OriginalPath, "frozen/parent.md");
	assert.equal(JSON.stringify(F.Session), Saved);
});

test("compares the actual quoted version on a nested session branch; neither the root nor the adjacent sibling is the baseline", () =>
{
	const F = example(full(Before)); F.Quote.SessionId = "root"; F.Quote.RootMessageId = "older-answer"; F.Quote.ParentMessageId = "older-answer";
	F.Session.Id = "branch2"; F.Session.ParentId = "branch1";
	const Root: ChatMessage = { ...F.Parent, Id: "older-answer", Text: "较早的回答", TurnId: "old" };
	const PriorUser: ChatMessage = { Id: "prior-user", Role: "user", Text: "解释这一步", TurnId: F.Parent.TurnId, Quote: answer_quote("root", Root.Id, "回答", Root.Text, "completed") };
	const Sibling = { ...F.Parent, Id: "sibling", Text: full("不相关的分支。"), TurnId: "sibling-turn" };
	F.Session.Messages.unshift(Root, PriorUser); F.Session.Messages.splice(-2, 0, Sibling);
	const Plan = compare_followup(F.Session, [{ Id: "branch1", ParentId: "root" }], F.Reply, true)!;
	assert.ok(Plan.Runs); assert.equal(Plan.Original, full(Before));
	assert.doesNotMatch(JSON.stringify(Plan.Runs), /较早的回答|不相关的分支|先答疑/);
	assert.ok(!F.Plan()?.Runs); assert.match(F.Plan()!.Reason!, /另一会话/);
});

test("only confirmed final integrated replies qualify, never commentary, explicitly local questions or example headings", () =>
{
	for(const Patch of [{ Phase: "commentary" }, { CompletionStatus: "partial" }, { CompletionStatus: undefined }, { ArchivedOnly: true }, { BackendResult: { Status: "unknown" } }, { Role: "reasoning" }] as Partial<ChatMessage>[])
	{
		const F = example(); Object.assign(F.Reply, Patch); assert.equal(F.Plan(), undefined);
	}
	for(const Text of ["只解释这一处求导，其他不用写。", "不重述全文，只讲符号。", "Only explain this step."])
	{
		const F = example(); F.User.Text = Text; assert.equal(F.Plan(), undefined);
	}
	for(const Text of ["这是局部答疑。", "在正文中提到整合后的完整说明。", "> ## 整合后的完整说明\n> 引文", "~~~md\n## 整合后的完整说明\n~~~", "    ## 整合后的完整说明"])
	{
		const F = example(); F.Reply.Text = Text; assert.equal(F.Plan(), undefined);
	}
	const F = example(); assert.equal(comparison_quote(F.Reply, F.Session.Messages, "second"), undefined);
	F.Reply.Phase = null; assert.ok(F.Plan()?.Runs); // Older single-response final, recorded completed.
	F.Session.Messages.push({ ...F.Reply, Id: "actual-final", Phase: "final_answer" }); assert.equal(F.Plan(), undefined);
	F.Session.Messages.pop(); F.Quote.FollowupMode = undefined; assert.equal(F.Plan(), undefined);
	F.User.Quote = null; assert.equal(F.Plan(), undefined);
});

test("a stale/missing source or unconfirmed history exposes the frozen quote only, not another parent", () =>
{
	for(const Change of ["version", "text", "range", "missing", "status", "parent-phase", "no-version", "partial-receipt", "unloaded"])
	{
		const F = example();
		if(Change === "version") { F.Parent.Text = "同一 ID 的其他内容，不得展示。"; }
		if(Change === "text") { F.Quote.SourceText = "只保存的快照"; }
		if(Change === "range") { F.Quote.SourceRange!.From = 1; }
		if(Change === "missing") { F.Session.Messages.shift(); }
		if(Change === "status") { F.Quote.SourceStatus = "unknown"; }
		if(Change === "parent-phase") { F.Parent.Phase = "commentary"; }
		if(Change === "no-version") { delete F.Quote.SourceVersion; }
		if(Change === "partial-receipt") { F.Parent.BackendResult = { Status: "partial", Metadata: {}, Text: Before }; }
		const Plan = compare_followup(F.Session, [], F.Reply, Change !== "unloaded")!;
		assert.ok(Plan.Reason, Change); assert.equal(Plan.Runs, undefined, Change);
		assert.equal(Plan.Original, F.Quote.SourceText); assert.equal(Plan.Current, F.Reply.Text);
	}
});

test("truncated capture falls back to the version-verified full parent, otherwise labels the stored fragment", () =>
{
	const F = example();
	F.Quote.SourceTruncated = true; F.Quote.SourceText = Before.slice(2, 8); F.Quote.SourceRange = { From: 2, To: 8, Total: Before.length };
	assert.equal(F.Plan()?.Runs, undefined); assert.equal(F.Plan()?.Original, Before); assert.equal(F.Plan()?.OriginalLabel, "上次回答全文");
	F.Parent.Text += "changed"; assert.equal(F.Plan()?.Original, Before.slice(2, 8)); assert.equal(F.Plan()?.OriginalLabel, "上次引用的片段");
});

test("complete formula, code, table and list survive blank lines and changes without inline slicing", () =>
{
	const A = ["$$\n\\begin{aligned}\nx&=1\\\\[2pt]\n\n y&=2\n\\end{aligned}\n$$", "~~~js\nconst a = 1;\n\n// end\n~~~", "| x | y |\n|---|---|\n| 1 | 2 |", "- 一：\n  续行\n\n  第二段\n- 二"];
	for(const Old of A)
	{
		const New = Old.replace(/1|一/, "$&+"), F = example(Middle + "\n\n" + Old, Middle + "\n\n" + New);
		assert.deepEqual(F.Plan()?.Runs?.at(-1), { Kind: "change", Before: Old, After: New });
	}
	const S = example(Middle, Middle); S.Reply.Text += '\n\n~~~codex-ui\n{"schemaVersion":1,"plots":[],"symbols":[{"id":"x","symbol":"$x$","meaning":"向量"}]}\n~~~';
	assert.deepEqual(S.Plan()?.Runs, [{ Kind: "same", Text: Middle, Count: 1 }]); assert.match(S.Plan()!.Current, /codex-ui/);
	S.Reply.Text = S.Reply.Text.replace('"schemaVersion":1', '"schemaVersion":99'); assert.ok(S.Plan()?.Reason);
});

test("reordering, repeated anchors, unclosed math/fences, missing parent section and conflicting boundaries fall back", () =>
{
	for(const [A, B] of [
		["A\n\nB\n\nC", "C\n\nB\n\nA"], ["A\n\nA\n\nB", "A\n\nB"], ["A\n\nB", "X\n\nY"], ["A\n\nB", "A\n\n$$\ny=1"], ["A\n\nB", "A\n\n~~~js\nunfinished"],
		["A\n\nB", "A\n\n" + Title + "\n\nC"], ["A\n\nB", "A\n\n## 另外一份解答\n\nC"]
	])
	{
		const F = example(A, B); assert.ok(F.Plan()?.Reason, A + " => " + B); assert.equal(F.Plan()?.Runs, undefined);
	}
	const F = example(); F.Session.Messages.unshift({ ...F.User, Id: "prev", TurnId: F.Parent.TurnId }); assert.ok(F.Plan()?.Reason);
	F.Reply.Text = "## 已捕获部分的整合说明\n\n" + After; assert.ok(F.Plan()?.Reason);
	const G = example(); G.Reply.Text = "下面给出整合后的完整说明：" + After; assert.ok(G.Plan()?.Reason);
});

test("additions and removals have only their real side; unchanged repeated runs are valid", () =>
{
	const Old = "A\n\nB\n\nB\n\nC", New = "pre\n\nA\n\nB\n\nB\n\nC";
	assert.deepEqual(example(Old, New).Plan()?.Runs, [{ Kind: "change", Before: "", After: "pre" }, { Kind: "same", Count: 4, Text: Old }]);
	assert.deepEqual(example(New, Old).Plan()?.Runs?.[0], { Kind: "change", Before: "pre", After: "" });
});
