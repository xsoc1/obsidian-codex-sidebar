import type { ChatMessage } from "./history";
import type { AnswerQuote } from "./prompt";
import { markdown_blocks, text_identity, type MarkdownBlock } from "./markdown-blocks";
import { inherited_quote_session } from "./quote-location";
import { interactive_output } from "./interactive/protocol";

interface SessionId { Id: string; ParentId?: string; }
export type ComparisonRun =
	| { Kind: "same"; Text: string; Count: number }
	| { Kind: "change"; Before: string; After: string };
export interface FollowupComparison
{
	Original: string;
	OriginalLabel: string;
	OriginalPath: string;
	Current: string;
	Runs?: ComparisonRun[];
	Reason?: string;
}

const Title = /^(?:(?:整合|补充|修订)(?:后|版)?的?(?:完整|全文)(?:说明|证明|解答|解释|推导)|已捕获部分的整合说明|(?:integrated|revised) (?:full |complete )?(?:explanation|proof|answer))$/i;
function local_only(Question: string): boolean
{
	return /(?:只|仅|单独)(?:需要?|要|用)?(?:解释|说明|回答|讲解|展开|讨论|给出)(?:一下)?(?:所选|选中|选段|局部|这(?:一|个)?(?:处|步|段|点|问|符号|公式|等式|部分)|此(?:处|步|段))/.test(Question)
		|| /(?:不(?:需要?|必|要|用)?|无需|别)(?:再|重新|完整)?(?:重述|复述|重写|整合|重复|展开|给出)(?:整[篇个份]|全文|完整|原(?:回答|说明|文)|其[他余]部分)/.test(Question)
		|| /\b(?:only (?:explain|discuss|answer) (?:this|the selected)|(?:do not|don.t|no need to) (?:rewrite|restate|repeat|integrate) (?:the |the full |the whole )?(?:answer|proof|explanation))\b/i.test(Question);
}

function marker(Block: MarkdownBlock): boolean
{
	if(Block.Kind !== "heading" && Block.Kind !== "paragraph" || Block.Text.includes("\n") || /^(?: {4}|\t)/.test(Block.Text)) { return false; }
	const Line = Block.Text.trim().replace(/^#{1,6}\s+/, "").replace(/\s+#+$/, "").replace(/[:：]$/, "").replace(/^(?:\*\*(.*)\*\*|__(.*)__)$/, (_, A, B) => A ?? B)
		.replace(/^(?:[一二三四五六七八九十\d]+[、.．)]|[（(][一二三四五六七八九十\d]+[）)])\s*/, "").replace(/[:：]$/, "").trim();
	const [Name] = Line.split(/[:：]\s*|\s+[—–-]\s+/);
	return Title.test(Name.trim());
}

function completed(M: ChatMessage): boolean
{
	return M.Role === "assistant" && M.Phase !== "commentary" && M.CompletionStatus === "completed" && (!M.BackendResult || M.BackendResult.Status === "completed") && !M.ArchivedOnly;
}

export function comparison_quote(Reply: ChatMessage, Messages: readonly ChatMessage[], ActiveTurn?: string | null): AnswerQuote | undefined
{
	if(!Reply.TurnId || Reply.TurnId === ActiveTurn || !completed(Reply)) { return; }
	const User = Messages.find(M => M.Role === "user" && M.TurnId === Reply.TurnId), Q = User?.Quote;
	if(!Q || Q.FollowupMode !== "integrated-v1" || User.Task || local_only(User.Text)) { return; }
	// A quote requests integration by default; it is not evidence that this answer actually integrated anything.
	if(!/(?:整合|补充|修订|integrated|revised)/i.test(Reply.Text)) { return; }
	const Declared = (B: MarkdownBlock) => B.Kind === "paragraph" && /^(?:下面|以下|接下来)(?:给出|是)(?:整合|修订|补充)后的完整(?:说明|证明|解答)[：:，。]/.test(B.Text);
	if(!markdown_blocks(Reply.Text).some(B => marker(B) || Declared(B))) { return; }
	return final_for_turn(Reply, Messages) ? Q : undefined;
}

function final_for_turn(M: ChatMessage, All: readonly ChatMessage[]): boolean
{
	if(!completed(M)) { return false; }
	if(!M.TurnId) { return true; }
	const Replies = All.filter(V => V.Role === "assistant" && V.TurnId === M.TurnId);
	return (Replies.filter(V => V.Phase === "final_answer").at(-1) ?? Replies.at(-1))?.Id === M.Id;
}

function section(Text: string, Integrated: boolean): MarkdownBlock[] | undefined
{
	if(Text.length > 100_000) { return; }
	let Blocks = markdown_blocks(Text);
	if(Blocks.some(B => !B.Closed)) { return; }
	if(Integrated)
	{
		const Titles = Blocks.filter(marker);
		if(Titles.length !== 1 || /已捕获部分/.test(Titles[0].Text)) { return; }
		const Heading = Titles[0], Level = /^ {0,3}(#{1,6})\s/.exec(Heading.Text)?.[1].length;
		Blocks = Blocks.slice(Blocks.indexOf(Heading) + 1);
		// A sibling heading might be a second answer, not part of the integrated version.
		if(Level && Blocks.some(B => B.Kind === "heading" && (B.Text.trimStart().match(/^#+/)?.[0].length ?? 0) <= Level)) { return; }
	}
	// Only omit a fence that the actual answer renderer promotes to a widget.
	if(Blocks.some(B => B.Kind === "code" && /^(?:`{3,}|~{3,})codex-ui\s*\r?\n/.test(B.Text)))
	{
		const UI = interactive_output(Text, true);
		if(UI.Status !== "ready") { return; }
		Blocks = Blocks.filter(B => B.From !== UI.From);
	}
	if(!Blocks.length || Blocks.length > 500) { return; }
	return Blocks;
}

interface Unit { Text: string; Content: boolean; }
function units(Blocks: MarkdownBlock[], Text: string): Unit[]
{
	const Result: Unit[] = [];
	for(let I = 0; I < Blocks.length; I++)
	{
		const First = Blocks[I]; let Last = First;
		// A lazy continuation of a list/quote is not an independent paragraph.
		while(I + 1 < Blocks.length && Blocks[I + 1].LineStart === Last.LineEnd + 1 && Last.Kind !== "heading" && Blocks[I + 1].Kind !== "heading") { Last = Blocks[++I]; }
		Result.push({ Text: Text.slice(First.From, Last.To).replace(/\r\n/g, "\n"), Content: First !== Last || First.Kind !== "heading" && First.Kind !== "separator" });
	}
	return Result;
}

function align(A: Unit[], B: Unit[]): ComparisonRun[] | undefined
{
	const index = (U: Unit[]) =>
	{
		const Positions = new Map<string, number>();
		U.forEach((V, I) => Positions.set(V.Text, Positions.has(V.Text) ? -1 : I));
		return Positions;
	};
	const KeysA = index(A), KeysB = index(B), Anchors: [number, number][] = [];
	for(const [Key, I] of KeysA)
	{
		const J = KeysB.get(Key);
		if(I >= 0 && J !== undefined && J >= 0)
		{
			if(Anchors.length && J <= Anchors.at(-1)![1]) { return; }
			Anchors.push([I, J]);
		}
	}
	const Runs: ComparisonRun[] = [];
	const join = (U: Unit[]) => U.map(V => V.Text).join("\n\n");
	let Matched = 0, ContentMatch = false;
	const same = (U: Unit[]) =>
	{
		if(!U.length) { return; }
		Matched += U.length; ContentMatch ||= U.some(V => V.Content);
		const Last = Runs.at(-1);
		if(Last?.Kind === "same") { Last.Count += U.length; Last.Text += "\n\n" + join(U); }
		else { Runs.push({ Kind: "same", Count: U.length, Text: join(U) }); }
	};
	let I = 0, J = 0;
	for(const [X, Y] of [...Anchors, [A.length, B.length]])
	{
		const Old = A.slice(I, X), New = B.slice(J, Y);
		if(Old.length === New.length && Old.every((V, K) => V.Text === New[K].Text)) { same(Old); }
		else
		{
			// A shared but unmatched block is repeated or moved. Don't choose an occurrence.
			if(Old.some(V => KeysB.has(V.Text)) || New.some(V => KeysA.has(V.Text))) { return; }
			Runs.push({ Kind: "change", Before: join(Old), After: join(New) });
		}
		if(X < A.length) { same([A[X]]); }
		I = X + 1; J = Y + 1;
	}
	if(!ContentMatch || Matched * 3 < Math.min(A.length, B.length)) { return; }
	return Runs;
}

export function compare_followup(Session: SessionId & { Messages: readonly ChatMessage[] }, Lineage: readonly SessionId[], Reply: ChatMessage, HistoryLoaded: boolean, ActiveTurn?: string | null): FollowupComparison | undefined
{
	const Q = comparison_quote(Reply, Session.Messages, ActiveTurn);
	if(!Q) { return; }
	const Result: FollowupComparison = { Original: Q.SourceText, OriginalLabel: Q.SourceTruncated || Q.SourceStatus === "incomplete" ? "上次引用的片段" : "上次引用的原文", OriginalPath: Q.SourcePath ?? "", Current: Reply.Text };
	const fallback = (Reason: string) => ({ ...Result, Reason });
	if(!HistoryLoaded) { return fallback("原会话记录尚未完整加载。"); }
	if(!inherited_quote_session(Session, Lineage, Q.SessionId)) { return fallback("引用来自另一会话，无法核对原版。"); }
	const Parent = Session.Messages.find(M => M.Id === Q.MessageId && M.Role === "assistant");
	if(!Parent || Parent.Id === Reply.Id) { return fallback("本会话找不到当时引用的回答。"); }
	if(!Q.SourceVersion || text_identity(Parent.Text) !== Q.SourceVersion) { return fallback("上次引用的原文版本无法核对。"); }
	const R = Q.SourceRange;
	if(Q.SourceTruncated)
	{
		if(R && R.Total === Parent.Text.length && Number.isSafeInteger(R.From) && Number.isSafeInteger(R.To) && R.From >= 0 && R.To <= R.Total && R.To >= R.From && Parent.Text.slice(R.From, R.To) === Q.SourceText)
		{
			Result.Original = Parent.Text; Result.OriginalLabel = Q.SourceStatus === "completed" && final_for_turn(Parent, Session.Messages) ? "上次回答全文" : "上次回答的已保存正文";
		}
		return fallback("追问时保存的引用快照不完整。");
	}
	if(Q.SourceText !== Parent.Text || R && (R.From !== 0 || R.To !== Parent.Text.length || R.Total !== R.To)) { return fallback("引用快照与上次回答的全文不一致。"); }
	if(Q.SourceStatus !== "completed" || !final_for_turn(Parent, Session.Messages)) { return fallback("引用时的完整回答未获确认。"); }
	const ParentUser = Parent.TurnId ? Session.Messages.find(M => M.Role === "user" && M.TurnId === Parent.TurnId) : undefined;
	const A = section(Parent.Text, !!ParentUser?.Quote), B = section(Reply.Text, true);
	if(!A || !B) { return fallback("无法确定完整说明的段落范围。"); }
	const Runs = align(units(A, Parent.Text), units(B, Reply.Text));
	return Runs ? { ...Result, Runs } : fallback("两版缺少足够的同序段落，或有重复、移位的段落。");
}
