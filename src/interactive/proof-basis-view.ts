import type { MarkdownBlock } from "../markdown-blocks";
import type { InteractivePanelOptions } from "./panel";
import { proof_source, unique_proof_block } from "./proof-basis";
import type { WalkthroughSpec } from "./structures";
import { offer_recheck, ui_element as el } from "./symbol-view";
import { validate_symbol } from "./symbols";

type Options = Pick<InteractivePanelOptions, "Contexts" | "Sources" | "OpenSource" | "Recheck" | "Active" | "Markdown"> & Partial<Pick<InteractivePanelOptions,"Followup">>;

/** Answer offsets come from the frozen Markdown block binding, never from formatted glyphs. */
export async function mount_proof_basis(Body: HTMLElement, Panel: HTMLElement, Group: WalkthroughSpec, Blocks: readonly MarkdownBlock[], Options: Options)
{
	const Owned: HTMLElement[] = [], Doc = Body.ownerDocument, Nodes = new Map<string, HTMLElement>();
	for(const N of Body.querySelectorAll<HTMLElement>("[data-codex-answer-block]")) { Nodes.set(N.dataset.codexAnswerBlock!, N); }
	const Context = Options.Contexts.length === 1 ? Options.Contexts[0] : null;
	const target = (Block: MarkdownBlock | undefined, Q: string) =>
	{
		if(!Block) { return; }
		const Node = Nodes.get(Block.Id);
		if(Node && Block.Kind === "list")
		{
			const Lines = Block.Text.split("\n"), Items = [...Node.children].filter(E => E.tagName === "LI");
			if(Items.length === Lines.length && Lines.every(L => /^\s*(?:[-+*]|\d+[.)])\s+/.test(L))) { const I = Lines.findIndex(L => L.includes(Q)); if(I >= 0) { return Items[I] as HTMLElement; } }
		}
		return Node;
	};
	// Closed disclosures in a long transcript should not typeset dozens of invisible formulae.
	const deferred = (E: HTMLElement, Text: string) =>
	{
		E.textContent = Text;
		if(!/[$*_\x60]/.test(Text)) { return; }
		try { validate_symbol({ id: "q", symbol: "引文", meaning: Text }); } catch { return; }
		const D = E.closest("details")!;
		const Render = () =>
		{
			if(!D.open || !Options.Active() || !D.isConnected) { return; }
			D.removeEventListener("toggle", Render);
			const Content = Doc.createElement("div");
			void Options.Markdown(Text, Content).then(() => { if(D.isConnected && Options.Active()) { E.replaceChildren(Content); } }).catch(() => {});
		};
		D.addEventListener("toggle", Render);
	};
	const quote = (Root: HTMLElement, Text: string) => deferred(el(Root, "blockquote", "codex-proof-quote markdown-rendered"), Text);
	const Uses = new Map<HTMLElement, { Name: string; Target: HTMLDetailsElement }[]>();
	const Steps = new Map<string, HTMLDetailsElement>(), Index = new Map<string, { Name: string; Target: HTMLDetailsElement }[]>();
	const Clean = () => { for(const E of Owned) { E.remove(); } };
	const go = (Node: HTMLElement) => { if(!Options.Active() || !Node.isConnected) { return; } Node.scrollIntoView({ block: "nearest" }); Node.focus({ preventScroll: true }); };
	const open = (D: HTMLDetailsElement) => { D.open = true; go(D.querySelector("summary")!); };
	const Handle = { dispose: Clean, show: (Id: string) => { const D = Steps.get(Id); if(D && Options.Active()) { open(D); } } };
	const action = (Root: HTMLElement, Label: string, Run: (Button: HTMLButtonElement) => void) =>
	{
		const B = el(Root, "button", "codex-proof-action", Label); B.type = "button"; B.addEventListener("click", () => { if(Options.Active()) { Run(B); } }); return B;
	};
	const place = (Target: HTMLElement | undefined, Label: string) =>
	{
		const D = Doc.createElement("details"); D.className = "codex-proof-basis"; D.dataset.codexProofUi = "";
		el(D, "summary", "", Label); Owned.push(D);
		if(Target?.tagName === "LI") { Target.append(D); }
		else if(Target) { Target.after(D); } else { Panel.append(D); }
		return D;
	};
	try
	{
		for(const B of Group.basis ?? [])
		{
			const Step = Group.steps.find(S => S.id === B.step)!, At = unique_proof_block(Blocks, B.at), Target = target(At, B.at);
			const D = place(Target, Target ? "这一步的依据" : "推导依据 · " + Step.symbol);
			Steps.set(B.step, D);
			if(!Target) { el(D, "p", "codex-proof-muted", "未能唯一定位到回答正文。"); }
			for(const N of B.needs)
			{
				const Row = el(D, "div", "codex-proof-need");
				deferred(el(Row, "div", "codex-proof-condition markdown-rendered"), N.condition);
				if(!Options.Active()) { Clean(); return Handle; }
				const Earlier = N.earlierQuote && unique_proof_block(Blocks, N.earlierQuote);
				const Prior = Earlier && At && Earlier.To <= At.From ? Earlier : undefined;
				const Ref = N.sourceQuote && proof_source(N.sourceQuote, Context, Options.Sources);
				let Origin: HTMLElement | undefined;
				if(N.sourceQuote && Ref)
				{
					quote(Row, N.sourceQuote);
					action(Row, Ref.Kind === "tool-read" ? "查看补读原句" : "查看本题原句", Btn => { void Options.OpenSource(Ref, Btn).catch(() => { if(Options.Active()) { Btn.textContent = "来源预览未打开"; } }); }).setAttribute("aria-haspopup", "dialog");
					Origin = target(unique_proof_block(Blocks, N.sourceQuote), N.sourceQuote);
				}
				else if(Prior && N.earlierQuote)
				{
					quote(Row, N.earlierQuote);
					Origin = target(Prior, N.earlierQuote);
					if(Origin) { const O = Origin; action(Row, "查看前一步", () => { O.tabIndex = -1; go(O); }); }
				}
				else if(N.sourceQuote && Options.Recheck)
				{
					quote(Row,N.sourceQuote);
					offer_recheck(Row,N.sourceQuote,Options);
				}
				else { el(Row, "div", "codex-proof-muted", N.sourceQuote || N.earlierQuote ? "未能在本题选段或前一步中唯一定位这条依据。" : "未提供这项条件的依据。"); }
				if(Options.Followup && (Ref || Prior)) { action(Row,"去掉这个条件呢？",()=>Options.Followup!("请只撤去「"+N.condition+"」，保留其余假设。说明原证明哪一步受影响、结论哪些部分仍成立；举反例时核对它满足其余全部条件，不能由证明失效断定结论为假。先解释，再整合重述，不改笔记。",B.at)); }
				if(Target && (Ref || Prior))
				{
					const Key = (Ref ? N.sourceQuote : N.earlierQuote)!;
					const List = Index.get(Key) ?? []; if(!List.some(E => E.Target === D)) { List.push({ Name: Step.symbol, Target: D }); } Index.set(Key, List);
				}
				if(Origin && Target && Origin !== Target)
				{
					const List = Uses.get(Origin) ?? []; if(!List.some(E => E.Target === D)) { List.push({ Name: Step.symbol, Target: D }); } Uses.set(Origin, List);
				}
			}
		}
		for(const [Origin, List] of Uses)
		{
			const D = place(Origin, "这个条件用在哪里");
			for(const Use of List) { action(D, Use.Name, () => open(Use.Target)); }
		}
		if(Index.size)
		{
			const D = place(undefined, "按条件查步骤");
			for(const [Key, List] of Index) { const Row = el(D, "div", "codex-proof-need"); quote(Row, Key); for(const U of List) { action(Row, U.Name, () => open(U.Target)); } }
		}
		return Handle;
	}
	catch(E) { Clean(); throw E; }
}
