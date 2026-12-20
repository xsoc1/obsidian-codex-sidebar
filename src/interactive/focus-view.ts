import type { InteractivePanelOptions } from "./panel";
import { challenge, focus_prose, marked_line, type FocusSpec } from "./focus";
import { offer_recheck, ui_element as el } from "./symbol-view";
import { locate_symbol } from "./symbols";
import { unique_proof_block } from "./proof-basis";
import type { MarkdownBlock } from "../markdown-blocks";
import { check_move } from "./reading-plan";
import { expression,roles } from "../math/expression";

type Section = "formula" | "proof" | "condition" | "game" | "quote";
const Labels: Record<Section, string> = { formula: "公式变换", proof: "证明状态", condition: "撤去条件", game: "量词挑战", quote: "原文" };
const Open = new WeakMap<HTMLElement, () => void>();
export function close_focus(Area?: HTMLElement | null) { if(Area) { Open.get(Area)?.(); } }

function action(Root: HTMLElement, Text: string, Run: (B: HTMLButtonElement) => void, Class = "")
{
	const B = el(Root,"button", Class, Text); B.type = "button"; B.addEventListener("click", () => Run(B)); return B;
}

export function mount_focus(Body: HTMLElement, Panel: HTMLElement, F: FocusSpec, Blocks: MarkdownBlock[], O: InteractivePanelOptions)
{
	const Doc = Body.ownerDocument, Clean: (() => void)[] = [];
	const Sections = (Object.keys(Labels) as Section[]).filter(K => F[K]);
	const Preferred=O.Plan==="conditions"?"condition":O.Plan;
	if(Preferred==="condition" || Preferred==="formula" || Preferred==="proof")
	{ Sections.sort((A,B)=>Number(B===Preferred)-Number(A===Preferred)); }
	let Page = Sections[0], Index = 0, Step = 0, Reverse = false, Removed = false;
	let Choice = F.game === "linear-limit" ? "1" : "100", Tried = "";
	let Exit: (() => void) | undefined;
	const At = F.at && unique_proof_block(Blocks, F.at);
	const Anchor = At && [...Body.querySelectorAll<HTMLElement>("[data-codex-answer-block]")].find(N => N.dataset.codexAnswerBlock === At.Id);
	let Source = F.quote ? locate_symbol({ id: F.id, symbol: "出处", meaning: "定位", quote: F.quote }, O.Contexts, O.Sources) : undefined;
	const show = (Origin: HTMLElement) =>
	{
		const Area = Body.closest<HTMLElement>(".codex-reading-area"), Log = Body.closest<HTMLElement>(".codex-messages");
		if(!O.Active() || !Area || !Log || !Origin.isConnected) { return; }
		close_focus(Area);
		const Scroll = Log.scrollTop, Inert = Log.inert;
		const Pane = el(Area, "section", "codex-focus");
		Pane.setAttribute("role","region");
		const Header = el(Pane,"div","codex-focus-head");
		const Active = () => O.Active() && Pane.isConnected && Open.get(Area) === close;
		let Renderer: ReturnType<NonNullable<typeof O.FocusRenderer>>;
		const close = () =>
		{
			if(Open.get(Area) !== close) { return; }
			Open.delete(Area); Renderer?.dispose(); Pane.remove(); Log.inert = Inert; Exit = undefined;
			if(O.Active() && Origin.isConnected) { Log.scrollTop = Scroll; Origin.focus({ preventScroll:true }); }
		};
		Exit = close; Open.set(Area, close);
		action(Header,"‹ 返回回答",close,"codex-focus-back");
		const Title = el(Header,"strong","", F.title); Title.id = "focus-" + crypto.randomUUID();
		Pane.setAttribute("aria-labelledby",Title.id);
		const Tabs = el(Pane,"div","codex-focus-tabs"); Tabs.hidden = Sections.length === 1;
		const Content = el(Pane,"div","codex-focus-body");
		const Footer = el(Pane,"div","codex-focus-footer");
		const Feedback = el(Footer,"span","codex-focus-status"); Feedback.setAttribute("role","status");
		const Ask = action(Footer, "继续追问", () =>
		{
			if(!Active()) { return; }
			const State = Page === "formula" ? "第 " + (Index + 1) + " 次变换（" + (Reverse ? "反向查看" : "正向") + "）" :
				Page === "proof" ? "第 " + (Step + 1) + " 步，当前目标：" + F.proof!.steps[Step].goal :
				Page === "condition" ? (Removed ? "撤去" : "保留") + F.condition!.drop :
				Page === "game" && Tried ? (F.game === "linear-limit" ? "δ=" : "N=") + Tried : "";
			close();
			O.Followup("请结合「" + F.title + "」的" + Labels[Page] + State + "进一步解释，再衔接原说明。", At ? F.at! : Blocks[0]?.Text ?? F.title);
		});
		Ask.classList.add("mod-cta");
		const Choices = new Map<Section, HTMLButtonElement>();
		function draw()
		{
			if(!Active()) { return; }
			const Focus = Doc.activeElement as HTMLElement | null;
			const Old = Focus && Content.contains(Focus) ? Focus.dataset.key : undefined;
			Renderer?.dispose();
			Renderer = O.FocusRenderer?.() ?? { render: O.Markdown, dispose: () => {} };
			const Root = Doc.createElement("div");
			const md = (Host: HTMLElement, Text: string, Class = "") =>
			{
				const Node = el(Host,"div","markdown-rendered codex-focus-text " + Class);
				void Renderer.render(Text, Node).catch(() => { if(Active()) { Node.textContent = Text; } });
			};
			const label = (Host: HTMLElement, Text: string) => el(Host,"div","codex-focus-label",Text);
			const card = (Text: string, Value: string, Accent = false) =>
			{
				const E = el(Root,"div",Accent ? "codex-focus-card is-key" : "codex-focus-card");
				label(E,Text); md(E, Value);
			};
			const more = (Text: string, Value: string) =>
			{
				const D = el(Root,"details","codex-focus-more"); el(D,"summary","",Text); md(D,Value);
			};
			const change = (Host: HTMLElement, Key: string, Name: string, Fn: () => void) =>
			{
				const B = action(Host, Name, () => { if(Active()) { Fn(); draw(); } }); B.dataset.key = Key; return B;
			};
			const pages = (I: number, Count: number, Set: (Next: number) => void) =>
			{
				const Row = el(Root,"div","codex-focus-pager");
				change(Row, "prev", "上一步", () => Set(I - 1)).disabled = I === 0;
				const Status = el(Row,"span","",(I+1) + " / " + Count); Status.setAttribute("role","status");
				change(Row, "next", "下一步", () => Set(I + 1)).disabled = I + 1 === Count;
				return Row;
			};
			for(const [K,B] of Choices) { B.setAttribute("aria-pressed",String(K === Page)); }
			Feedback.textContent = Labels[Page];
			if(Page === "formula" && F.formula)
			{
				const A = F.formula, M = A.moves[Index];
				const R = pages(Index, A.moves.length, N => Index = N);
				change(R,"reverse",Reverse ? "正向看" : "反向看",() => Reverse = !Reverse);
				const Pair = [marked_line(A.lines[Index], M.from),marked_line(A.lines[Index+1], M.to)];
				if(Reverse) { Pair.reverse(); }
				for(const [I,Line] of Pair.entries())
				{
					if(I) { el(Root,"div","codex-focus-arrow","↓"); }
					md(Root,"$$\n" + Line + "\n$$", "codex-focus-equation");
				}
				card(Reverse ? "回看原步骤 · 不推断逆命题" : "这一步用到", M.rule, true);
				const Report=check_move(A,Index);
				if(Report)
				{
					const Local=el(Root,"div","codex-move-verdict");
					Local.dataset.verdict=Report.Result.State;
					el(Local,"div","","按实标量核验："+Report.Result.Reason);
					if(O.Check) { action(Local,"核验这一步",()=>O.Check!(Report.Goal)); }
				}
				const Roles=roles(expression(A.lines[Index]));
				if(Roles.length) { el(Root,"div","codex-step-roles",Roles.join(" · ")); }
				if(M.detail) { more("展开中间运算", M.detail); }
				if(M.substitutions)
				{
					const Pairs = el(Root,"div","codex-focus-pairs"); label(Pairs,"定理中的对象"); label(Pairs,"这里代入");
					for(const P of M.substitutions) { md(Pairs,"$"+P.general+"$"); md(Pairs,"$"+P.actual+"$"); }
				}
			}
			if(Page === "proof" && F.proof)
			{
				const P = F.proof, S = P.steps[Step];
				pages(Step, P.steps.length, N => Step = N);
				card("当前目标",S.goal,true);
				const Known = el(Root,"details","codex-focus-more"); Known.open = true;
				el(Known,"summary","","已有条件与此前所得");
				for(const V of [...P.known,...P.steps.slice(0,Step).map(S => S.result)]) { md(Known,V); }
				if(S.uses) { card("本步调用",S.uses.join("；")); }
				card("推导",S.step); card("新增结论",S.result); card("接下来",S.remaining,true);
				Feedback.textContent = "AI 梳理 · 非形式验证";
			}
			if(Page === "condition" && F.condition)
			{
				const C = F.condition;
				card("只改变这一项", C.drop,true);
				const Toggle = change(Root,"condition",Removed ? "恢复条件" : "撤去这一条件",() => Removed = !Removed);
				Toggle.setAttribute("aria-pressed",String(Removed));
				card("保留条件", C.keep.join("；"));
				card("原情形", C.before);
				if(Removed)
				{
					card("对照情形", C.after);
					const Checks = el(Root,"div","codex-focus-card"); label(Checks,"核对剩余条件");
					for(const Check of C.checks) { md(Checks, Check); }
					card("原证明受影响处", C.breaks);
					card(({ counterexample:"反例 · 原结论不再有保证", gap:"证明断点 · 尚不能否定结论", survives:"结论仍成立" })[C.verdict], C.conclusion,true);
					card("仍然成立", C.remains);
				}
				Feedback.textContent = "只作对照，不改原题";
			}
			if(Page === "game" && F.game)
			{
				const Linear = F.game === "linear-limit", Var = Linear ? "δ" : "N";
				card("挑战", Linear ? "对 $f(x)=2x$，取 $\\varepsilon=1$。你能让每个满足 $0<|x|<\\delta$ 的点都有 $|2x|<1$ 吗？" :
					(F.game === "powers-open" ? "$f_n(x)=x^n$，$0\\le x<1$。" : "$f_n(x)=x/(n+x)$，$x\\ge0$。") + "取 $\\varepsilon=1/2$。你能选出一个 $N$，让每个 $n\\ge N$、每个 $x$ 都有 $|f_n(x)|<1/2$ 吗？");
				const Form = el(Root,"form","codex-focus-form"), L = el(Form,"label","","你选 " + Var);
				const Input = el(L,"input"); Input.type = "text"; Input.maxLength = 20; Input.inputMode = Linear ? "decimal" : "numeric"; Input.value = Choice; Input.dataset.key = "input";
				const Submit = el(Form,"button","mod-cta","挑战"); Submit.type = "submit";
				Input.addEventListener("input", () => { Choice = Input.value; Feedback.textContent = ""; });
				Form.addEventListener("submit", E =>
				{
					E.preventDefault(); if(!Active()) { return; }
					try
					{
						Choice = Input.value.trim();
						if(!/^\d{1,7}(?:\.\d{1,12})?$/.test(Choice)) { throw Error("请用十进制正数作答"); }
						challenge(F.game!, Number(Choice)); Tried = Choice; draw();
					}
					catch(ErrorValue) { Feedback.textContent = (ErrorValue as Error).message; }
				});
				if(Tried)
				{
					const Round = challenge(F.game,Number(Tried));
					card((Round.Pass ? "成立" : "找到反例") + " · " + Var + " = " + Tried, Round.Reply,true);
					change(Root,"retry","重新选择 " + Var,() => { Tried = ""; Choice = ""; });
				}
				more("查看一般证明",challenge(F.game,1).Proof);
			}
			if(Page === "quote" && F.quote && Source)
			{
				label(Root,Source.Source ? "正在解释的原句" : "待核对的引句");
				const Block = el(Root,"blockquote","codex-focus-quote");
				try { md(Block,focus_prose(F.quote)); } catch { Block.textContent = F.quote; }
				el(Root,"p","codex-focus-note", Source.Message);
				if(Source.Source)
				{
					const Ref = Source.Source;
					el(Root,"p","codex-focus-note",Ref.CurrentPath ?? Ref.Path);
					action(Root,"预览原文",B => { if(Active()) { void O.OpenSource(Ref,B).catch(() => { Feedback.textContent = "预览未打开"; }); } });
					if(O.Locate) { action(Root,"定位原文", () => { if(Active()) { close(); O.Locate!(Ref); } }); }
				}
				else if(O.Recheck && Source.Status === "unverified")
				{
					offer_recheck(Root,F.quote,{ ...O, Active },Ref =>
					{
						Source = { Status:"matched", Source:Ref, Quote:F.quote, Message:"已按补读时的版本与范围核对原句" }; draw();
					});
				}
				if(O.Correct) { action(Root,"不是这里", () => { if(Active()) { close(); O.Correct!(); } }); }
			}
			Content.replaceChildren(Root); Content.scrollTop = 0;
			if(Old) { (Root.querySelector<HTMLElement>('[data-key="' + Old + '"]:not(:disabled)') ?? Root.querySelector<HTMLElement>("input,button:not(:disabled)"))?.focus({ preventScroll:true }); }
		}
		for(const K of Sections)
		{
			Choices.set(K, action(Tabs, Labels[K], () => { Page = K; draw(); }));
		}
		Pane.addEventListener("keydown", E => { if(E.key === "Escape" && !E.isComposing) { E.preventDefault(); E.stopPropagation(); close(); } });
		Log.inert = true; draw(); Pane.tabIndex = -1; Pane.focus({preventScroll:true});
	};
	const Trigger = action(Panel, (Page === "quote" ? "正在解释" : Labels[Page]) + " · " + F.title + "  ›", show, "codex-focus-open");
	Trigger.dataset.codexProofUi = "";
	if(Anchor) { Anchor.after(Trigger); }
	else if(F.quote) { Body.before(Trigger); }
	Clean.push(() => Trigger.remove());
	// Bind only unique, exact host TeX. Other math and user selections remain untouched.
	const M = [...Body.querySelectorAll<HTMLElement>(".math-block,.math-inline")].filter(Node =>
	{
		const T = Node.querySelector("mjx-math")?.getAttribute("data-latex")?.trim();
		return T && !Node.matches("[role=button],.codex-focus-math") && (F.formula?.lines.includes(T) || (Anchor && Anchor.contains(Node) && F.at?.includes(T)));
	});
	const tex = (N: HTMLElement) => N.querySelector("mjx-math")?.getAttribute("data-latex")?.trim();
	for(const N of M)
	{
		const T = tex(N)!;
		if(M.filter(X => tex(X) === T).length !== 1) { continue; }
		const Tab = N.getAttribute("tabindex"), Role = N.getAttribute("role");
		const click = () =>
		{
			if(Doc.defaultView?.getSelection()?.toString()) { return; }
			if(F.formula?.lines.includes(T)) { Page = "formula"; Index = Math.min(F.formula.lines.indexOf(T), F.formula.moves.length - 1); }
			show(N);
		};
		const key = (E: KeyboardEvent) => { if(E.key === "Enter" || E.key === " ") { E.preventDefault(); click(); } };
		N.tabIndex=0; N.setAttribute("role","button"); N.classList.add("codex-focus-math"); N.addEventListener("click",click); N.addEventListener("keydown",key);
		Clean.push(() => { N.removeEventListener("click",click); N.removeEventListener("keydown",key); N.classList.remove("codex-focus-math");
			for(const [K,V] of [["role",Role],["tabindex",Tab]] as const) { if(V === null) { N.removeAttribute(K); } else { N.setAttribute(K,V); } }
		});
	}
	return () => { Exit?.(); for(const Dispose of Clean) { Dispose(); } };
}
