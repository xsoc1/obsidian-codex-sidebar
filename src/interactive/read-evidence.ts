import type { SourceReference } from "../sources";
import { text_identity } from "../markdown-blocks";
import { interactive_output } from "./protocol";
import { answer_labels, declarations } from "./math-labels";

// Read pages live only for this driver and turn. Durable refs contain only the quoted subrange.
export class ReadEvidence
{
	private Pages = new Map<string, { Ref: SourceReference; Text: string }[]>();
	private key(Thread: string, Turn: string) { return JSON.stringify([Thread, Turn]); }

	remember(Thread: string, Turn: string, Ref: SourceReference, Result: unknown): void
	{
		if(Ref.Kind !== "tool-read" || Ref.PathExact !== true || !Ref.Range || !Ref.Version || !Thread || !Turn) { return; }
		const Key = this.key(Thread, Turn), Pages = this.Pages.get(Key) ?? [];
		// Only called after tool_read_reference validated this exact successful reply.
		const Item = (Result as { contentItems: { type: string; text: string }[] }).contentItems.find(I => I.type === "inputText");
		if(!Item || Pages.length >= 12 || Pages.some(P => P.Ref.Id === Ref.Id)) { return; }
		const Page = JSON.parse(Item.text);
		if(Page.version !== Ref.Version || Page.offset !== Ref.Range.From || Page.text.length !== Ref.Range.To - Ref.Range.From || Page.text.length > 64000) { return; }
		Pages.push({ Ref, Text: Page.text }); this.Pages.set(Key, Pages);
		if(this.Pages.size > 4) { this.Pages.delete(this.Pages.keys().next().value!); }
	}

	forget(Thread: string, Turn: string): void { this.Pages.delete(this.key(Thread, Turn)); }

	quotes(Thread: string, Turn: string, Answer: string): SourceReference[]
	{
		const Pages = this.Pages.get(this.key(Thread, Turn));
		if(!Pages?.length || !Answer) { return []; }
		const Spec = interactive_output(Answer, true).Spec;
		const Quotes = new Set(Spec ? [
			...(Spec.focus ?? []).map(F => F.quote),
			...(Spec.walkthroughs ?? []).flatMap(W => (W.basis ?? []).flatMap(B => B.needs.map(N => N.sourceQuote))),
			...Spec.symbols.map(S => S.quote),
			...(Spec.relations ?? []).flatMap(R => R.nodes.map(N => N.quote)),
			...(Spec.walkthroughs ?? []).flatMap(W => W.steps.map(S => S.quote))
		] : []);
		// Capture only mathematical declarations actually mentioned in the
		// answer, while the exact per-turn text is still available.
		const Wanted=answer_labels(Answer);
		for(const Page of Pages)
		{
			if(!Wanted.size || Quotes.size>=23) { break; }
			for(const Item of declarations(Page.Text,Wanted))
			{
				if((Item.From>0 || Page.Ref.Range?.From===0) && Quotes.size<23) { Quotes.add(Item.Quote); }
			}
		}
		const Refs: SourceReference[] = [];
		for(const Q of Quotes)
		{
			if(!Q?.trim() || Q.length > 512 || Refs.length >= 23) { continue; }
			// Two different hits suffice to reject ambiguous text; overlapping pages at one offset are one hit.
			const Seen = new Set<string>();
			for(const { Ref, Text } of Pages)
			{
				if(Seen.size >= 2) { break; }
				for(let I = Text.indexOf(Q); I >= 0 && Seen.size < 2; I = Text.indexOf(Q, I + 1))
				{
					const From = Ref.Range!.From + I;
					const Origin = JSON.stringify([Ref.Host, Ref.Path, Ref.Version, From]);
					if(Seen.has(Origin)) { continue; }
					Seen.add(Origin);
					const Range = { From, To: From + Q.length, Total: Ref.Range!.Total };
					Refs.push({ ...Ref, Id: "read-quote-" + text_identity(JSON.stringify([Ref.Id, Range, Q])), Anchor: Q, Range, Truncated: Ref.Truncated || Q.length < Text.length });
				}
			}
		}
		return Refs;
	}
}
