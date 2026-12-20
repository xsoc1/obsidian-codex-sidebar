import type { ContextSnapshot } from "../prompt";
import type { SourceReference } from "../sources";
import { interactive_markdown, type InteractiveOutput } from "./protocol";
import { render_applications } from "./assumption-view";
import type { Application } from "./assumptions";
import { InteractiveStateStore, type InteractiveState } from "./state";
import { plot_values } from "./plot";
import { render_plot } from "./plot-view";
import { render_symbol_detail, symbol_reading } from "./symbol-view";
import { render_relation, render_walkthrough, structures_reading } from "./structures-view";
import { mount_proof_basis } from "./proof-basis-view";
import { mount_focus } from "./focus-view";
import { proof_blocks } from "./proof-basis";
import type { ReadingPlan } from "./reading-plan";

export interface InteractivePanelOptions
{
	Scope: string; SessionId: string; MessageId: string;
	Contexts: readonly ContextSnapshot[]; Sources: readonly SourceReference[];
	MathLinks?:ReadonlyMap<string,import("./math-references").MathLink>;
	Applications?:readonly Application[];
	Plan?:ReadingPlan;
	Check?:(Goal:string,Fact?:string)=>void;
	Storage: { getItem(Key: string): string | null; setItem(Key: string, Value: string): void };
	Active: () => boolean;
	Markdown: (Text: string, Root: HTMLElement) => Promise<void>;
	FocusRenderer?: () => { render: InteractivePanelOptions["Markdown"]; dispose: () => void };
	Locate?: (Source: SourceReference) => void;
	Correct?: () => void;
	Recheck?: (Quote: string) => Promise<SourceReference | undefined>;
	OpenSource: (Source: SourceReference, Trigger: HTMLButtonElement) => Promise<string>;
	Followup: (Question: string, Selection: string) => void;
	Copy: (Text: string) => Promise<void>;
}

function element<K extends keyof HTMLElementTagNameMap>(Root: HTMLElement, Tag: K, Class = "", Text = ""): HTMLElementTagNameMap[K]
{
	const E = Root.ownerDocument.createElement(Tag); E.className = Class; E.textContent = Text; Root.append(E); return E;
}

export async function render_interactive(Parent: HTMLElement, Body: HTMLElement, Text: string, Output: InteractiveOutput, Options: InteractivePanelOptions): Promise<() => void>
{
	if(Output.Status === "none") { return () => {}; }
	if(Output.Status==="ready" && Output.Spec)
	{
		const S=Output.Spec;
		const Heavy=!!(S.plots.length||S.symbols.length||S.relations?.length||S.walkthroughs?.length);
		const Plain=Options.Plan==="plain";
		const Primary=Options.Plan==="tree" || Options.Plan==="conditions"&&Options.Applications?.length;
		if(Plain || Primary && Heavy)
		{
			// The primary check is cheap. Charts, math and interactive state
			// for secondary views need not delay the first readable answer.
			const Raw=[...Body.querySelectorAll("pre code")].filter(C=>C.textContent?.trim()===Output.Raw);
			if(Raw.length===1) { Raw[0].closest("pre")!.hidden=true; }
			const Host=element(Parent,"section","codex-interactive is-navigation-only");
			let Alive=true,Dispose:(()=>void)|undefined;
			const Active=()=>Alive && Options.Active();
			if(!Plain && Options.Applications?.length) { render_applications(Host,Options.Applications,{...Options,Active}); }
			const More=element(Host,"details","codex-optional-reading");
			element(More,"summary","",Plain?"可选阅读工具":"其他阅读工具");
			More.addEventListener("toggle",function mount(){
				if(!More.open || !Active()) { return; }
				More.removeEventListener("toggle",mount);
				void render_interactive(More,Body,Text,Output,{
					...Options,Plan:"default",Applications:Plain?Options.Applications:undefined,Active
				}).then(Stop=>{ if(Active()) { Dispose=Stop; } else { Stop(); } }).catch(()=>{
					if(Active()) { element(More,"div","codex-interactive-status","阅读工具未能打开，正文仍可阅读。"); }
				});
			});
			return ()=>{Alive=false;Dispose?.();Host.remove();};
		}
	}
	const Panel = element(Parent, "section", "codex-interactive"), Status = element(Panel, "div", "codex-interactive-status"); Status.setAttribute("role", "status");
	if(Output.Status !== "ready" || !Output.Spec)
	{
		Status.textContent = Output.Status === "pending" ? "交互内容待回答完整完成后启用" : "交互内容未启用: " + Output.Error;
		// Keep the exact failed payload inspectable without letting an invalid
		// graph take over the reading area. Do not move text outside the answer.
		if(Output.Status==="invalid" && Output.Raw)
		{
			const Codes=[...Body.querySelectorAll("pre code")].filter(C=>C.textContent?.trim()===Output.Raw);
			if(Codes.length===1)
			{
				const Pre=Codes[0].closest("pre")!;
				const Fold=Body.ownerDocument.createElement("details");
				Fold.className="codex-interactive-raw";
				element(Fold,"summary","","查看未启用的交互数据");
				Pre.before(Fold);Fold.appendChild(Pre);
				Pre.hidden=true;
				Fold.addEventListener("toggle",()=>{Pre.hidden=!Fold.open;});
			}
		}
		return () => Panel.remove();
	}
	const Spec = Output.Spec, Disposers: (() => void)[] = [];
	let Alive = true, Ticket = 0, Store: InteractiveStateStore | undefined, StorageError = "";
	const Active = () => Alive && Options.Active();
	if(Options.Applications?.length) { render_applications(Panel,Options.Applications,{...Options,Active}); }
	let State: InteractiveState = { Values: Object.fromEntries(Spec.plots.map(P => [P.id, plot_values(P)])), Symbol: "" };
	try { Store = new InteractiveStateStore(Options.Storage, Options.Scope, Options.SessionId, Options.MessageId, Spec); State = Store.load(); }
	catch(E) { Store = undefined; StorageError = E instanceof Error ? E.message : "本设备交互状态无法读取"; Status.textContent = StorageError + "; 本次调整暂不保存"; }
	const Save = () =>
	{
		if(!Active()) { return; }
		try { Store?.save(State); Status.textContent = Store ? "交互状态已保存在本设备" : StorageError + "; 本次调整暂不保存"; }
		catch(E) { Status.textContent = E instanceof Error ? E.message : "交互状态未保存"; }
	};
	const Pins = new Map<string, Record<string, number>>();
	let Copy: HTMLButtonElement | undefined;
	if(Spec.math && !Spec.plots.length && !Spec.symbols.length && !Spec.focus?.length && !Spec.relations?.length && !Spec.walkthroughs?.length)
	{ Panel.classList.add("is-navigation-only"); }
	const copy_label = () => (Spec.focus?.length || Spec.math) && !Spec.plots.length ? "复制阅读版" : Pins.size ? "复制阅读版（含对照参数）" : Spec.relations?.length || Spec.walkthroughs?.length ? "复制阅读版与当前选择" : "复制阅读版与当前参数";
	const plot_parameters = (Id: string, Delimiter = "") =>
	{
		const wrap = (V: Record<string, number>) => Delimiter + JSON.stringify(V) + Delimiter;
		const Pinned = Pins.get(Id);
		return "当前参数: " + wrap(State.Values[Id]) + (Pinned ? "; 对照参数: " + wrap(Pinned) : "");
	};
	for(const P of Spec.plots)
	{
		const Root = element(Panel, "div", "codex-interactive-plot");
		let PinStore = P.parameters.length ? Store?.plot_pin(P.id) : undefined, PinError = "";
		try { const Initial = PinStore?.load(); if(Initial) { Pins.set(P.id, Initial); } }
		catch { PinStore = undefined; PinError = "对照参数无法读取，本次对照暂不保存。"; }
		const Plot = render_plot(Root, P, State.Values[P.id], Values => { if(Active()) { State.Values[P.id] = Values; Save(); } }, Active, {
			initial: Pins.get(P.id),
			changed: Pinned =>
			{
				if(!Active()) { return; }
				if(Pinned) { Pins.set(P.id, Pinned); } else { Pins.delete(P.id); }
				Ask.textContent = Pinned ? "带两组参数追问" : "带当前参数追问";
				if(Copy) { Copy.textContent = copy_label(); }
				try { if(PinStore) { PinStore.save(Pinned); PinStatus.textContent = ""; } }
				catch(E) { PinStatus.textContent = "对照未保存：" + (E instanceof Error ? E.message : String(E)); }
			}
		});
		Disposers.push(Plot.dispose);
		const Ask = element(Root, "button", "codex-interactive-followup", Pins.has(P.id) ? "带两组参数追问" : "带当前参数追问"); Ask.type = "button";
		Ask.addEventListener("click", () => { if(Active()) { Options.Followup(`请结合图“${P.title}”继续解释. 函数 y=${P.expression}; ${plot_parameters(P.id)}. 请连接完整说明与这些参数的作用.`, P.expression); } });
		const PinStatus = element(Root, "div", "codex-interactive-status", PinError); PinStatus.setAttribute("role", "status");
	}
	if(Spec.symbols.length)
	{
		const Symbols = element(Panel, "div", "codex-interactive-symbols"), Label = element(Symbols, "div", "codex-interactive-heading", "符号与条件");
		Label.id = "codex-symbols-" + crypto.randomUUID();
		const Choices = element(Symbols, "div", "codex-symbol-choices"); Choices.setAttribute("role", "group"); Choices.setAttribute("aria-labelledby", Label.id);
		const Detail = element(Symbols, "div", "codex-symbol-detail"); Detail.id = "codex-symbol-detail-" + crypto.randomUUID();
		let InlineOrigin: HTMLElement | undefined;
		const Buttons = new Map<string, HTMLButtonElement>();
		const Select = async (Id: string, Persist: boolean) =>
		{
			if(!Active()) { return; }
			const S = Spec.symbols.find(S => S.id === Id)!; State.Symbol = Id;
			if(Persist) { Save(); }
			for(const [Key, B] of Buttons) { B.setAttribute("aria-pressed", String(Key === Id)); }
			const Current = ++Ticket, Next = Detail.ownerDocument.createElement("div"), CurrentSelection = () => Active() && Ticket === Current;
			await render_symbol_detail(Next, S, { ...Options, Active: CurrentSelection, Status: Message => { Status.textContent = Message; } }, `请进一步解释符号 ${S.symbol} 的含义、使用条件及它在原说明中的作用.`, "追问此符号");
			if(InlineOrigin)
			{
				const Back = element(Next, "button", "codex-symbol-back", "返回刚才的符号"); Back.type = "button";
				Back.addEventListener("click", () => { if(Active() && InlineOrigin?.isConnected) { InlineOrigin.scrollIntoView({ block: "nearest" }); InlineOrigin.focus({ preventScroll: true }); } });
			}
			if(Active() && Ticket === Current) { Detail.replaceChildren(Next); }
		};
		for(const S of Spec.symbols)
		{
			const Button = element(Choices, "button", "codex-symbol-choice"); Button.type = "button"; Button.setAttribute("aria-pressed", "false");
			await Options.Markdown(S.symbol, Button); Buttons.set(S.id, Button);
			Button.addEventListener("click", () => { void Select(S.id, true).catch(E => { Status.textContent = String(E); }); });
		}
		// Native MathJax exposes the exact original TeX. Do not guess from glyph text.
		for(const Math of Body.querySelectorAll<HTMLElement>(".math-inline"))
		{
			const Latex = Math.querySelector("mjx-math")?.getAttribute("data-latex");
			const Matches = Spec.symbols.filter(S => S.symbol.match(/^\$([^$\n]+)\$$/)?.[1] === Latex);
			if(!Latex || Matches.length !== 1) { continue; }
			const S = Matches[0], Previous = ["role", "tabindex", "aria-label", "aria-controls"].map(Name => [Name, Math.getAttribute(Name)] as const);
			Math.classList.add("codex-symbol-inline"); Math.setAttribute("role", "button"); Math.tabIndex = 0; Math.setAttribute("aria-label", "查看符号 " + Latex + " 的含义与条件"); Math.setAttribute("aria-controls", Detail.id);
			const Click = () =>
			{
				if(!Active() || Body.ownerDocument.defaultView?.getSelection()?.toString()) { return; }
				InlineOrigin = Math;
				void Select(S.id, true).then(() => { if(Active()) { Detail.scrollIntoView({ block: "nearest" }); } }).catch(E => { Status.textContent = String(E); });
			};
			const Key = (E: KeyboardEvent) => { if(E.key === "Enter" || E.key === " ") { E.preventDefault(); Click(); } };
			Math.addEventListener("click", Click); Math.addEventListener("keydown", Key);
			Disposers.push(() => { Math.removeEventListener("click", Click); Math.removeEventListener("keydown", Key); Math.classList.remove("codex-symbol-inline"); for(const [Name, Value] of Previous) { if(Value === null) { Math.removeAttribute(Name); } else { Math.setAttribute(Name, Value); } } });
		}
		await Select(State.Symbol || Spec.symbols[0].id, false);
	}
	for(const Group of [...(Spec.relations ?? []), ...(Spec.walkthroughs ?? [])])
	{
		if(!Active()) { break; }
		let ShowBasis: ((Id: string) => void) | undefined;
		if("basis" in Group && Group.basis?.length && Output.From !== undefined && Output.To !== undefined)
		{
			const Basis = await mount_proof_basis(Body, Panel, Group, proof_blocks(Text, Output.From, Output.To), { ...Options, Active });
			Disposers.push(Basis.dispose); ShowBasis = Basis.show;
		}
		const ViewOptions = { ...Options, Active, ShowBasis, Status: (Message: string) => { if(Active()) { Status.textContent = Message; } }, Changed: (Id: string) => { if(Active()) { State.Views = { ...State.Views, [Group.id]: Id }; Save(); } } };
		const View = await ("nodes" in Group ? render_relation(Panel, Group, State.Views?.[Group.id], ViewOptions) : render_walkthrough(Panel, Group, State.Views?.[Group.id], ViewOptions));
		Disposers.push(View.dispose);
	}
	if(Spec.focus?.length && Output.From !== undefined && Output.To !== undefined)
	{
		const Blocks = proof_blocks(Text,Output.From,Output.To);
		for(const F of Spec.focus) { Disposers.push(mount_focus(Body,Panel,F,Blocks,{ ...Options, Active })); }
	}
	Copy = element(Panel, "button", "codex-interactive-copy", copy_label()); Copy.type = "button";
	Copy.addEventListener("click", () =>
	{
		if(!Active()) { return; }
		const Reading = [interactive_markdown(Text, Output), ...Spec.plots.map(P => `### ${P.title}\n\n函数: \`${P.expression}\`; ${plot_parameters(P.id, "`")}.\n\n${P.caption ?? ""}`), ...(State.Symbol ? ["当前符号: " + Spec.symbols.find(S => S.id === State.Symbol)!.symbol] : []), ...Spec.symbols.map(S => `### ${S.symbol}\n\n${symbol_reading(S, Options)}`), ...structures_reading(Spec.relations ?? [], Spec.walkthroughs ?? [], State, Options)].join("\n\n");
		void Options.Copy(Reading).then(() => { if(Active()) { Status.textContent = "已复制普通 Markdown 阅读版"; } }).catch(E => { if(Active()) { Status.textContent = String(E); } });
	});
	const Raw = element(Panel, "details", "codex-interactive-raw"); element(Raw, "summary", "", "交互数据"); element(Raw, "pre", "", Output.Raw);
	// Bind Markdown blocks before this step; ordinary answer selections keep original offsets.
	const Code = [...Body.querySelectorAll("pre code")].filter(C => C.textContent?.trim() === Output.Raw);
	if(Code.length === 1) { Code[0].closest("pre")!.hidden = true; }
	return () => { Alive = false; Ticket++; Disposers.forEach(Dispose => Dispose()); Panel.remove(); };
}
