import { test } from "node:test";
import assert from "node:assert/strict";
import { plot_values, sample_plot, validate_plot, type PlotSpec } from "../src/interactive/plot";
import { render_plot } from "../src/interactive/plot-view";
import { render_interactive } from "../src/interactive/panel";
import { interactive_output } from "../src/interactive/protocol";
import { InteractiveStateStore } from "../src/interactive/state";

function heat(): PlotSpec
{
	return { id: "heat-example", title: "热方程: 衰减的正弦波", expression: "exp(-t)*sin(x)", x: { min: -Math.PI, max: Math.PI }, y: { min: -1.2, max: 1.2 }, parameters: [{ name: "t", label: "时间", min: 0, max: 5, step: 0.1, value: 0 }], caption: "原创示例: u_t = u_xx。" };
}

function formula(Expression: string, Min: number = -1, Max: number = 1): PlotSpec
{
	return { id: "formula", title: "公式核验", expression: Expression, x: { min: Min, max: Max }, parameters: [] };
}

function near(Actual: number | null, Expected: number): void
{
	assert.notEqual(Actual, null); assert.ok(Math.abs(Actual! - Expected) < 1e-12, `${Actual} != ${Expected}`);
}

test("heat sample preserves endpoints and exact amplitude with explicit time", () =>
{
	const Spec = heat(), Initial = sample_plot(Spec, undefined, 5), Later = sample_plot(Spec, { t: 1 }, 5);
	assert.deepEqual(Initial.map(P => P.x), [-Math.PI, -Math.PI / 2, 0, Math.PI / 2, Math.PI]);
	near(Initial[1].y, -1); near(Initial[2].y, 0); near(Initial[3].y, 1);
	near(Later[1].y, -Math.exp(-1)); near(Later[3].y, Math.exp(-1));
	assert.equal(Spec.parameters[0].value, 0);
});

test("bounded grammar implements mathematical precedence, right powers, constants and unary functions", () =>
{
	for(const [Expression, Expected] of [
		["2+3*4", 14], ["(2+3)*4", 20], ["2^3^2", 512], ["-2^2", -4], ["(-2)^2", 4], ["2^-2", 0.25],
		["8/4/2", 1], ["8-4-2", 2], [".5+1e-2+1.", 1.51], ["sin(pi/2)+log(e)", 2],
		["sqrt(9)+abs(-2)+cos(0)+tan(0)", 6], ["asin(1)+acos(0)+atan(1)", 5 * Math.PI / 4], [" + - - 3 ", 3]
	] as const) { near(sample_plot(formula(Expression), undefined, 2)[0].y, Expected); }
});

test("undefined, overflow and intermediate domain failures are explicit null breaks", () =>
{
	assert.deepEqual(sample_plot(formula("1/x"), undefined, 3).map(P => P.y), [-1, null, 1]);
	assert.deepEqual(sample_plot(formula("sqrt(x)"), undefined, 3).map(P => P.y), [null, 0, 1]);
	assert.deepEqual(sample_plot(formula("log(x)"), undefined, 3).map(P => P.y), [null, null, 0]);
	for(const Expression of ["exp(1000)", "1/(1/0)", "0*exp(1000)", "(-1)^.5", "acos(2)", "0/0"])
	{
		assert.ok(sample_plot(formula(Expression)).every(P => P.y === null), Expression);
	}
});

test("parameter snapshots are complete, independently copied, clamped and snapped from min", () =>
{
	const Spec = heat(); Spec.parameters.push({ name: "a", label: "幅值", min: -0.25, max: 0.75, step: 0.1, value: -0.25 });
	Spec.expression = "a*exp(-t)*sin(x)";
	assert.deepEqual(plot_values(Spec), { t: 0, a: -0.25 });
	assert.deepEqual(plot_values(Spec, { t: 0.26 }), { t: 0.3, a: -0.25 });
	assert.deepEqual(plot_values(Spec, { t: -100, a: 100 }), { t: 0, a: 0.75 });
	assert.deepEqual(plot_values(Spec, { t: Number.MAX_VALUE }), { t: 5, a: -0.25 });
	const Input = { t: 1.24 }, Values = plot_values(Spec, Input); Values.a = 0;
	assert.deepEqual(Input, { t: 1.24 }); assert.equal(Spec.parameters[1].value, -0.25);
	Spec.parameters[0].max = 1; Spec.parameters[0].step = 0.3;
	assert.equal(plot_values(Spec, { t: 1 }).t, 0.9);
	Spec.parameters[0].value = 0.26; assert.equal(validate_plot(Spec).parameters[0].value, 0.3);
	const Clean = validate_plot(Spec); Clean.x.min = -100; Clean.parameters[0].value = 0;
	assert.equal(Spec.x.min, -Math.PI); assert.equal(Spec.parameters[0].value, 0.26);
});

test("parameter inputs reject unknown keys, coercion, prototypes and nonfinite values", () =>
{
	for(const Value of [{ x: 1 }, { z: 1 }, { t: NaN }, { t: Infinity }, { t: "1" }, null, [], JSON.parse('{"__proto__":1}'), { constructor: 1 }, Object.create({ t: 1 })])
	{
		assert.throws(() => plot_values(heat(), Value as Record<string, number>));
		assert.throws(() => sample_plot(heat(), Value as Record<string, number>));
	}
	let Read = false;
	const Accessor = Object.defineProperty({}, "t", { get() { Read = true; return 1; } });
	assert.throws(() => plot_values(heat(), Accessor)); assert.equal(Read, false);
	assert.deepEqual(plot_values(heat(), Object.assign(Object.create(null), { t: 1 })), { t: 1 });
});

test("strict nested schema rejects unknown fields, missing values, hostile names and bad bounds", () =>
{
	const Cases: unknown[] = [null, [], "plot", {}, { ...heat(), script: "alert(1)" }, { ...heat(), id: "../plot" }, { ...heat(), id: "__proto__" }, { ...heat(), title: "" }, { ...heat(), title: "a".repeat(121) }, { ...heat(), caption: "a".repeat(501) }, { ...heat(), title: "\u0000" }, { ...heat(), y: undefined }, { ...heat(), caption: undefined }];
	for(const Range of [{ min: 1, max: 1 }, { min: 2, max: 1 }, { min: 0, max: Infinity }, { min: -1e7, max: 0 }, { min: 0, max: 1e-10 }, { min: 0, max: 1, extra: true }])
	{
		Cases.push({ ...heat(), x: Range }, { ...heat(), y: Range });
	}
	for(const Name of ["x", "pi", "e", "sin", "__proto__", "constructor", "prototype", "toString", "a.b", "a b", "a".repeat(33)])
	{
		const Spec = heat(); Spec.parameters[0].name = Name; Cases.push(Spec);
	}
	for(const Patch of [{ min: NaN }, { max: -1 }, { step: 0 }, { step: -1 }, { step: Infinity }, { step: 6 }, { step: 1e-8 }, { value: 6 }, { value: NaN }, { label: "" }, { extra: true }])
	{
		const Spec = heat(); Object.assign(Spec.parameters[0], Patch); Cases.push(Spec);
	}
	const Duplicate = heat(); Duplicate.parameters.push({ ...Duplicate.parameters[0] }); Cases.push(Duplicate);
	const TooMany = heat(); TooMany.parameters = Array.from({ length: 5 }, (_, Index) => ({ ...TooMany.parameters[0], name: "a" + Index })); Cases.push(TooMany);
	const Sparse = heat(); Sparse.parameters = Array(1); Cases.push(Sparse);
	const Extra = heat(); Object.assign(Extra.parameters, { other: 1 }); Cases.push(Extra);
	const SymbolKey = heat(); Object.assign(SymbolKey, { [Symbol("bad")]: true }); Cases.push(SymbolKey);
	for(const Value of Cases) { assert.throws(() => validate_plot(Value), JSON.stringify(Value)); }
	const Four = heat(); Four.parameters = Array.from({ length: 4 }, (_, Index) => ({ ...Four.parameters[0], name: "a" + Index })); Four.expression = "a0+a1+a2+a3+x";
	assert.equal(validate_plot(Four).parameters.length, 4);
	let Read = false;
	const Accessor = Object.defineProperty(heat(), "title", { get() { Read = true; return "bad"; } });
	assert.throws(() => validate_plot(Accessor)); assert.equal(Read, false);
	const ArrayAccessor = heat(); Object.defineProperty(ArrayAccessor.parameters, "0", { get() { Read = true; return heat().parameters[0]; } });
	assert.throws(() => validate_plot(ArrayAccessor)); assert.equal(Read, false);
});

test("expressions cannot escape into JavaScript, property access, implicit multiplication or unknown names", () =>
{
	for(const Expression of ["", " ", "Math.sin(x)", "window", "process.exit()", "fetch('https://example.org')", "Function(x)", "eval(x)", "x.constructor", "x['constructor']", "__proto__", "constructor", "globalThis", "x=1", "x;1", "(()=>1)()", "new Date()", "[x]", "{x}", "`x`", "x?1:0", "x||1", "x**2", "x%2", "1//2", "2x", "sin x", "sin()", "sin(x,1)", "min(1,2)", "x+y", "x x", "()", "(x", "x)", "1e999", "NaN", "Infinity", "π", "x+", "/*x*/1"])
	{
		assert.throws(() => validate_plot(formula(Expression)), Expression);
	}
});

test("length, tokens, AST depth, parenthesis depth and sampling have fixed budgets", () =>
{
	assert.equal(sample_plot(heat()).length, 257); assert.equal(sample_plot(heat(), undefined, 1025).length, 1025);
	for(const Count of [0, 1, -1, 2.5, 1026, 1e9, NaN, Infinity]) { assert.throws(() => sample_plot(heat(), undefined, Count)); }
	assert.throws(() => validate_plot(formula("1".repeat(513))));
	assert.throws(() => validate_plot(formula("(".repeat(33) + "x" + ")".repeat(33))));
	assert.throws(() => validate_plot(formula("-".repeat(33) + "x")));
	assert.throws(() => validate_plot(formula(Array(34).fill("x").join("+"))));
	assert.throws(() => validate_plot(formula("-".repeat(257) + "x")));
	const Balanced = (Depth: number): string => Depth ? "(" + Balanced(Depth - 1) + "+" + Balanced(Depth - 1) + ")" : "x";
	assert.equal(sample_plot(formula(Balanced(5)), undefined, 2)[1].y, 32);
	assert.throws(() => validate_plot(formula(Balanced(6) + "+x+x")), /token/);
});

class Element
{
	children: Element[] = [];
	parentElement: Element | null = null;
	className = "";
	textContent = "";
	value = "";
	type = "";
	min = "";
	max = "";
	step = "";
	id = "";
	htmlFor = "";
	disabled = false;
	hidden = false;
	Attributes = new Map<string, string>();
	Listeners = new Map<string, Set<() => void>>();
	classList = { add: (Name: string) => { this.className += (this.className ? " " : "") + Name; } };
	ownerDocument = { createElement: (Tag: string) => new Element(Tag), createElementNS: (_Namespace: string, Tag: string) => new Element(Tag) };
	constructor(readonly Tag: string = "div") {}
	setAttribute(Key: string, Value: string): void { this.Attributes.set(Key, Value); if(Key === "class") { this.className = Value; } }
	appendChild(Child: Element): Element { this.children.push(Child); Child.parentElement = this; return Child; }
	append(Child: Element): void { this.appendChild(Child); }
	querySelectorAll(Selector: string): Element[] { assert.equal(Selector, "pre code"); return []; }
	addEventListener(Name: string, Listener: () => void): void { if(!this.Listeners.has(Name)) { this.Listeners.set(Name, new Set()); } this.Listeners.get(Name)!.add(Listener); }
	removeEventListener(Name: string, Listener: () => void): void { this.Listeners.get(Name)?.delete(Listener); }
	fire(Name: string): void { for(const Listener of this.Listeners.get(Name) ?? []) { Listener(); } }
	remove(): void { if(this.parentElement) { this.parentElement.children = this.parentElement.children.filter(Child => Child !== this); this.parentElement = null; } }
	all(): Element[] { return [this, ...this.children.flatMap(Child => Child.all())]; }
	all_text(): string { return this.textContent + this.children.map(Child => Child.all_text()).join("\n"); }
	by_class(Name: string): Element { const E = this.all().find(N => N.className === Name); assert.ok(E, Name); return E; }
}

test("DOM sliders update existing SVG/labels, emit copied parameter state, reset and dispose without side effects", () =>
{
	const Parent = new Element(), Changes: Record<string, number>[] = [], Spec = heat();
	const View = render_plot(Parent as unknown as HTMLElement, Spec, { t: 1 }, Values => { Changes.push({ ...Values }); Values.t = 5; });
	const Nodes = Parent.all(), Input = Nodes.find(E => E.Tag === "input")!, Path = Nodes.find(E => E.Tag === "path")!, Output = Nodes.find(E => E.Tag === "output")!, Reset = Nodes.find(E => E.Tag === "button")!, Chart = Nodes.find(E => E.Tag === "svg")!;
	assert.equal(Input.value, "1"); assert.equal(Input.min, "0"); assert.equal(Input.max, "5"); assert.equal(Input.step, "0.1"); assert.equal(Reset.disabled, false);
	assert.equal(Nodes.find(E => E.Tag === "label")!.htmlFor, Input.id); assert.match(Input.id, /^codex-plot-/);
	assert.match(Chart.Attributes.get("aria-label")!, /exp\(-t\)\*sin\(x\)/); assert.match(Parent.all_text(), /有限采样/); assert.match(Parent.all_text(), /原创示例/); assert.equal(Changes.length, 0);
	const Original = Path.Attributes.get("d"); Input.value = "2.24"; Input.fire("input");
	assert.equal(Input.value, "2.2"); assert.equal(Output.textContent, "2.2"); assert.deepEqual(View.values(), { t: 2.2 }); assert.deepEqual(Changes, [{ t: 2.2 }]);
	assert.notEqual(Path.Attributes.get("d"), Original); assert.deepEqual(Parent.all(), Nodes);
	const Snapshot = View.values(); Snapshot.t = 99; assert.deepEqual(View.values(), { t: 2.2 });
	Input.fire("input"); assert.equal(Changes.length, 1);
	Reset.fire("click"); assert.deepEqual(View.values(), { t: 0 }); assert.equal(Output.textContent, "0"); assert.equal(Reset.disabled, true); assert.equal(Changes.length, 2);
	assert.ok(Nodes.every(E => !E.Attributes.has("title"))); assert.ok(Nodes.every(E => !E.className || E.className.split(" ").every(C => C.startsWith("codex-plot"))));
	View.dispose(); View.dispose(); Input.value = "4"; Input.fire("input"); Reset.fire("click");
	assert.equal(Parent.children.length, 0); assert.equal(Changes.length, 2); assert.deepEqual(View.values(), { t: 0 });
});

test("DOM renders safe text, clipped/no-domain states, and separate paths around breaks", () =>
{
	const Parent = new Element(), Spec = formula("1/x"); Spec.title = "<img src=x onerror=alert(1)>"; Spec.caption = "<script>unsafe</script>";
	const View = render_plot(Parent as unknown as HTMLElement, Spec, undefined, () => assert.fail("not an inference or initial callback"));
	const Nodes = Parent.all(), Data = Nodes.find(E => E.Tag === "path")!.Attributes.get("d")!;
	assert.equal((Data.match(/M/g) ?? []).length, 2); assert.ok(!/NaN|Infinity/.test(Data)); assert.match(Parent.all_text(), /1 个采样断点/);
	assert.ok(Nodes.every(E => E.Tag !== "script" && E.Tag !== "img")); assert.ok(Nodes.find(E => E.className === "codex-plot-title")!.textContent.startsWith("<img")); View.dispose();
	for(const Expression of ["log(-1)", "1e308"])
	{
		const Root = new Element(); render_plot(Root as unknown as HTMLElement, formula(Expression), undefined, () => {});
		assert.match(Root.all_text(), Expression === "log(-1)" ? /当前采样均无定义/ : /超出纵轴/);
		assert.ok(!/NaN|Infinity/.test(Root.all().find(E => E.Tag === "path")!.Attributes.get("d")!));
	}
});

test("late input and reset cannot mutate a cached plot after its session is inactive", () =>
{
	const Parent = new Element(), Changes: unknown[] = []; let Active = true;
	const View = render_plot(Parent as unknown as HTMLElement, heat(), { t: 2 }, V => Changes.push(V), () => Active);
	const Nodes = Parent.all(), Input = Nodes.find(E => E.Tag === "input")!, Path = Nodes.find(E => E.Tag === "path")!, Reset = Nodes.find(E => E.Tag === "button")!, Original = Path.Attributes.get("d");
	Active = false; Input.value = "4"; Input.fire("input"); Reset.fire("click");
	assert.deepEqual(View.values(), { t: 2 }); assert.equal(Input.value, "2"); assert.equal(Path.Attributes.get("d"), Original); assert.equal(Changes.length, 0);
	Active = true; Input.value = "3"; Input.fire("input"); assert.deepEqual(View.values(), { t: 3 }); assert.equal(Changes.length, 1); View.dispose();
});

test("invalid render data fails before attaching DOM or calling Changed", () =>
{
	const Parent = new Element();
	assert.throws(() => render_plot(Parent as unknown as HTMLElement, heat(), { invalid: 1 }, () => assert.fail()));
	assert.throws(() => render_plot(Parent as unknown as HTMLElement, formula("alert(x)"), undefined, () => assert.fail()));
	assert.equal(Parent.children.length, 0);
});

test("automatic axes stay fixed during decay and multiple cards have distinct accessible slider IDs", () =>
{
	const Parent = new Element(), Spec = heat(); delete Spec.y;
	const First = render_plot(Parent as unknown as HTMLElement, Spec, undefined, () => {});
	const Nodes = Parent.all(), Input = Nodes.find(E => E.Tag === "input")!, Labels = Nodes.filter(E => E.Tag === "text").map(E => E.textContent), Path = Nodes.find(E => E.Tag === "path")!, Before = Path.Attributes.get("d");
	Input.value = "5"; Input.fire("input");
	assert.deepEqual(Parent.all().filter(E => E.Tag === "text").map(E => E.textContent), Labels); assert.notEqual(Path.Attributes.get("d"), Before);
	const Second = render_plot(Parent as unknown as HTMLElement, Spec, { t: 1 }, () => {});
	const Ids = Parent.all().filter(E => E.Tag === "input").map(E => E.id); assert.equal(new Set(Ids).size, 2);
	First.dispose(); assert.deepEqual(Second.values(), { t: 1 }); assert.equal(Parent.children.length, 1); Second.dispose();
});

function power(): PlotSpec
{
	return { ...formula("x^n", 0, 1), id: "power", title: "幂函数", y: {min: 0, max: 1}, parameters: [{ name: "n", label: "指数 n", min: 1, max: 8, step: 1, value: 2 }] };
}

test("pin x^2, move to x^8 on the same axes; reset keeps the reference and unpin permits a new one", () =>
{
	const Root = new Element(), Pins: unknown[] = [];
	let Active = true;
	const View = render_plot(Root as unknown as HTMLElement, power(), undefined, () => {}, () => Active, { changed: V => { Pins.push(V && { ...V }); if(V) { V.n = 1; } } });
	const Pin = Root.by_class("codex-plot-pin"), Legend = Root.by_class("codex-plot-legend"), Chart = Root.by_class("codex-plot-svg");
	const Input = Root.by_class("codex-plot-slider"), Live = Root.by_class("codex-plot-path"), Reset = Root.by_class("codex-plot-reset");
	const Axes = Chart.all().filter(E => E.Tag === "text").map(E => E.textContent);
	const set = (N: number) => { Input.value = String(N); Input.fire("input"); };
	assert.equal(Pin.Tag, "button"); assert.equal(Pin.type, "button"); assert.equal(Pin.Attributes.get("aria-controls"), Chart.id);
	assert.ok(Legend.hidden); assert.equal(Pin.textContent, "固定作对照");
	Pin.fire("click"); const Ref = Root.by_class("codex-plot-reference"), Original = Ref.Attributes.get("d")!;
	assert.equal(Ref.parentElement, Live.parentElement); assert.equal(Original, Live.Attributes.get("d")); assert.ok(Ref.Attributes.get("stroke-dasharray")); assert.equal(Pin.textContent, "取消对照");
	assert.ok(!Legend.hidden); set(8);
	assert.match(Original, /L140\.00,130\.50 /); assert.match(Live.Attributes.get("d")!, /L140\.00,173\.32 /);
	for(const Path of [Live, Ref]) { assert.match(Path.Attributes.get("d")!, /L280\.00,0\.00$/); }
	assert.equal(Ref.Attributes.get("d"), Original); assert.deepEqual(Chart.all().filter(E => E.Tag === "text").map(E => E.textContent), Axes);
	assert.match(Legend.all_text(), /当前（实线）：n = 8/); assert.match(Legend.all_text(), /对照（虚线）：n = 2/);
	const Desc = Chart.all().find(E => E.Tag === "desc")!; assert.equal(Chart.Attributes.get("aria-describedby"), Desc.id); assert.match(Desc.textContent, /实线.*8.*虚线.*2/);
	Reset.fire("click"); assert.equal(Ref.Attributes.get("d"), Live.Attributes.get("d")); assert.deepEqual(Pins, [{n: 2}]);
	Active = false; Pin.fire("click"); assert.ok(Ref.parentElement); Active = true;
	Pin.fire("click"); assert.ok(Legend.hidden); assert.equal(Ref.parentElement, null);
	set(6); Pin.fire("click"); Reset.fire("click");
	assert.match(Legend.all_text(), /当前（实线）：n = 2/); assert.match(Legend.all_text(), /对照（虚线）：n = 6/);
	View.dispose(); Pin.fire("click"); assert.deepEqual(Pins, [{n: 2}, undefined, {n: 6}]);
});

test("each curve reports its own gaps and clipping, including an entirely undefined curve", () =>
{
	const Root = new Element(), Spec = power();
	Spec.expression = "1/(x-n/4)"; Spec.y = { min: -2, max: 2 };
	render_plot(Root as unknown as HTMLElement, Spec, {n: 8}, () => {}, undefined, { initial: {n: 2} });
	const [Live, Ref] = Root.by_class("codex-plot-legend").children;
	assert.doesNotMatch(Live.textContent, /断点|超出/); assert.match(Ref.textContent, /1 个采样断点.*超出/);
	assert.equal(Root.by_class("codex-plot-reference").Attributes.get("d")!.match(/M/g)?.length, 2);
	const Other = new Element(); Spec.expression = "sqrt(x-n+2)";
	render_plot(Other as unknown as HTMLElement, Spec, {n: 8}, () => {}, undefined, { initial: {n: 2} });
	assert.match(Other.by_class("codex-plot-legend").children[0].textContent, /均无定义/);
	assert.doesNotMatch(Other.by_class("codex-plot-legend").children[1].textContent, /均无定义/);
	const Static = new Element(); render_plot(Static as unknown as HTMLElement, formula("x"), undefined, () => {});
	assert.ok(!Static.all().some(E => E.className === "codex-plot-pin"));
});

function storage()
{
	const Data = new Map<string, string>();
	return { Data, getItem: (K: string) => Data.get(K) ?? null, setItem: (K: string, V: string) => { Data.set(K, V); } };
}

test("plot pins survive remount; only explicit copy/draft actions include both parameter sets for that plot", async () =>
{
	const Root = new Element(), Body = new Element(), S = storage(), Questions: string[][] = [], Copies: string[] = [];
	const Spec = { schemaVersion: 1, plots: [power(), heat()], symbols: [] };
	const Text = "完整解答。\n\n```codex-ui\n" + JSON.stringify(Spec) + "\n```", Output = interactive_output(Text, true);
	const mount = () => render_interactive(Root as unknown as HTMLElement, Body as unknown as HTMLElement, Text, Output, {
		Scope: "device", SessionId: "session", MessageId: "answer", Storage: S, Contexts: [], Sources: [],
		Active: () => true, Markdown: async () => {}, OpenSource: async () => "", Copy: async T => { Copies.push(T); }, Followup: (Q, Selection) => Questions.push([Q, Selection])
	});
	let dispose = await mount();
	const graph = () => Root.all().filter(E => E.className === "codex-interactive-plot");
	graph()[0].by_class("codex-plot-pin").fire("click");
	const Input = graph()[0].by_class("codex-plot-slider"); Input.value = "8"; Input.fire("input");
	dispose(); dispose = await mount(); const [A, B] = graph();
	assert.equal(Questions.length + Copies.length, 0);
	assert.match(A.by_class("codex-plot-legend").all_text(), /实线.*8\s+对照（虚线）：n = 2/);
	assert.ok(B.by_class("codex-plot-legend").hidden);
	const Ask = A.by_class("codex-interactive-followup"); assert.equal(Ask.textContent, "带两组参数追问");
	assert.match(Root.by_class("codex-interactive-copy").textContent, /含对照参数/);
	Ask.fire("click"); assert.match(Questions[0][0], /当前参数: {"n":8}; 对照参数: {"n":2}/); assert.equal(Questions[0][1], "x^n");
	B.by_class("codex-interactive-followup").fire("click"); assert.doesNotMatch(Questions[1][0], /对照/);
	Root.by_class("codex-interactive-copy").fire("click"); assert.match(Copies[0], /完整解答。/); assert.match(Copies[0], /当前参数: `{"n":8}`; 对照参数: `{"n":2}`/); assert.doesNotMatch(Copies[0], /codex-ui/);
	A.by_class("codex-plot-pin").fire("click"); dispose(); dispose = await mount(); assert.ok(graph()[0].by_class("codex-plot-legend").hidden);
	assert.equal(Root.by_class("codex-interactive-copy").textContent, "复制阅读版与当前参数");
	graph()[0].by_class("codex-interactive-followup").fire("click"); Root.by_class("codex-interactive-copy").fire("click");
	assert.doesNotMatch(Questions[2][0] + Copies[1], /对照参数/); dispose();
});

test("v1 sliders remain readable and writable independently of pins; pin conflicts and corruption do not overwrite records", () =>
{
	const S = storage(), Spec = {schemaVersion: 1 as const, plots: [power()], symbols: []};
	const store = (D = "d", Session = "s", Message = "m", V = Spec) => new InteractiveStateStore(S, D, Session, Message, V);
	const A = store(), Legacy = JSON.stringify({schemaVersion: 1, Spec: JSON.stringify(Spec), Revision: 4, Values: {power: {n: 8}}, Symbol: ""});
	S.setItem(A.Key, Legacy); const State = A.load(), Pin = A.plot_pin("power"), Stale = store().plot_pin("power");
	assert.equal(State.Values.power.n, 8); assert.equal(Pin.load(), undefined); assert.equal(Stale.load(), undefined);
	Pin.save({n: 2}); assert.equal(S.getItem(A.Key), Legacy); assert.throws(() => Stale.save({n: 6}), /重新打开/);
	State.Values.power.n = 5; A.save(State); assert.deepEqual(Object.keys(JSON.parse(S.getItem(A.Key)!)).sort(), Object.keys(JSON.parse(Legacy)).sort());
	assert.deepEqual(store().plot_pin("power").load(), {n: 2});
	for(const Other of [store("other"), store("d","other"), store("d","s","other"), store("d","s","m",{...Spec, plots: [{...power(), expression: "n*x"}]})]) { assert.equal(Other.plot_pin("power").load(), undefined); }
	const PinKey = [...S.Data.keys()].find(K => K !== A.Key)!;
	assert.equal(S.getItem(PinKey), '{"n":2}');
	for(const Values of [{}, {n: 2.5}, {n: 99}, {n: 3, stray: 0}, ["bad"]])
	{
		const Bad = JSON.stringify(Values); S.setItem(PinKey, Bad);
		const Reader = store().plot_pin("power"); assert.throws(() => Reader.load()); assert.throws(() => Reader.save(undefined));
		assert.equal(S.getItem(PinKey), Bad); assert.equal(store().load().Values.power.n, 5);
	}
});

test("a failed pin write leaves the comparison usable and never prevents legacy slider saves", async () =>
{
	const Root = new Element(), S = storage(), Spec = power();
	Spec.parameters.push({ name: "a", label: "振幅", min: 0, max: 4, step: 1, value: 3 }); Spec.expression = "a*x^n";
	const Text = "```codex-ui\n" + JSON.stringify({schemaVersion: 1, plots: [Spec], symbols: []}) + "\n```";
	let RefusePin = true;
	const dispose = await render_interactive(Root as unknown as HTMLElement, new Element() as unknown as HTMLElement, Text, interactive_output(Text, true), {
		Scope: "device", SessionId: "session", MessageId: "answer", Contexts: [], Sources: [], Active: () => true,
		Storage: { ...S, setItem: (K, V) => { if(RefusePin && K.includes(":pin:")) { throw Error("quota"); } S.setItem(K, V); } },
		Markdown: async () => {}, OpenSource: async () => "", Copy: async () => {}, Followup: () => {}
	});
	const Pin = Root.by_class("codex-plot-pin"), Input = Root.by_class("codex-plot-slider");
	Pin.fire("click"); assert.match(Root.all_text(), /对照未保存：quota/); assert.equal(S.Data.size, 0);
	Input.value = "8"; Input.fire("input");
	assert.match(Root.by_class("codex-plot-legend").all_text(), /对照（虚线）：n = 2, a = 3/);
	assert.match(Root.all_text(), /对照未保存：quota/); assert.deepEqual(JSON.parse([...S.Data.values()][0]).Values.power, {n: 8, a: 3});
	RefusePin = false; Pin.fire("click"); assert.doesNotMatch(Root.all_text(), /quota/);
	dispose();
});
