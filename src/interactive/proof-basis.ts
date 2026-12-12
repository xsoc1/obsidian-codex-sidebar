import { markdown_blocks, type MarkdownBlock } from "../markdown-blocks";
import type { ContextSnapshot } from "../prompt";
import type { SourceReference } from "../sources";
import { locate_symbol, validate_symbol } from "./symbols";
import { data_list, data_record } from "./validation";

export interface ProofNeed { condition: string; sourceQuote?: string; earlierQuote?: string; }
export interface ProofBasis { step: string; at: string; needs: ProofNeed[]; }

function literal(V: unknown, Max = 512): string
{
	if(typeof V !== "string" || !V.trim() || V.length > Max || /[\u0000-\u0009\u000b\u000c\u000e-\u001f]/.test(V)) { throw Error("证明依据需要限长的非空文字"); }
	return V;
}

export function validate_basis(Value: unknown, Steps: readonly { id: string }[]): ProofBasis[]
{
	const Seen = new Set<string>();
	return data_list(Value, Steps.length, 1).map(Item =>
	{
		const B = data_record(Item, ["step", "at", "needs"]), step = literal(B.step, 64);
		if(Seen.has(step) || !Steps.some(S => S.id === step)) { throw Error("证明依据必须引用本组的唯一步骤"); }
		Seen.add(step);
		return { step, at: literal(B.at), needs: data_list(B.needs, 6, 1).map(V =>
		{
			const N = data_record(V, ["condition", "sourceQuote", "earlierQuote"], ["condition"]);
			if("sourceQuote" in N && "earlierQuote" in N) { throw Error("一条依据只能指向一处来源"); }
			const condition = literal(N.condition, 240);
			validate_symbol({ id: "need", symbol: "条件", meaning: condition });
			return { condition, ...("sourceQuote" in N ? { sourceQuote: literal(N.sourceQuote) } : {}), ...("earlierQuote" in N ? { earlierQuote: literal(N.earlierQuote) } : {}) };
		}) };
	});
}

export function proof_blocks(Text: string, FenceFrom: number, FenceTo: number): MarkdownBlock[]
{
	return markdown_blocks(Text).filter(B => (B.To <= FenceFrom || B.From >= FenceTo) && B.Closed && !["code", "footnote", "separator"].includes(B.Kind));
}

export function unique_proof_block(Blocks: readonly MarkdownBlock[], Quote: string): MarkdownBlock | undefined
{
	const Candidates = Blocks.filter(B => B.Text.includes(Quote));
	if(Candidates.length !== 1 || Candidates[0].Text.indexOf(Quote) !== Candidates[0].Text.lastIndexOf(Quote)) { return; }
	return Candidates[0];
}

/** A neighbouring exercise or an earlier turn is not evidence for the selected problem. */
export function proof_source(Quote: string, Context: ContextSnapshot | null, Sources: readonly SourceReference[]): SourceReference | undefined
{
	if(Context?.Mapping === "仅位置")
	{
		const Reads = Sources.filter(R => R.Kind === "tool-read" && R.PathExact === true && R.Path === Context.Path && R.VersionKind === "cli-output" && R.Range && R.Version);
		const M = locate_symbol({ id: "read", symbol: "条件", meaning: "补读原句", quote: Quote }, [], Reads);
		return M.Status === "matched" ? M.Source : undefined;
	}
	if(!Context || !["源文本", "源块", "PDF文本层"].includes(Context.Mapping)) { return; }
	const Text = Context.Kind === "选区" ? Context.SelectedText : Context.Text;
	if(!Text.includes(Quote) || Text.indexOf(Quote) !== Text.lastIndexOf(Quote)) { return; }
	// A broad capture with multiple labelled exercises cannot identify which is meant.
	const Boundaries = Text.match(/(?:^|\n)\s*(?:#{1,6}\s*|>\s*)?(?:第[零一二三四五六七八九十百\d]+题|[甲乙丙丁]题|题[甲乙丙丁]|(?:例题?|习题|题目)\s*[\d一二三四五六七八九十]+|\d+[.、)]\s+)/g);
	if((Boundaries?.length ?? 0) > 1) { return; }
	const Refs = Sources.filter(R => R.Host === "client-snapshot" && R.Path === Context.Path && R.CapturedAt === Context.CapturedAt && R.Version === Context.Version && R.Purpose !== "explanation" && R.Mapping !== "PDF页图");
	const Match = locate_symbol({ id: "proof", symbol: "条件", meaning: "本题原句", quote: Quote }, [Context], Refs);
	return Match.Status === "matched" ? Match.Source : undefined;
}
