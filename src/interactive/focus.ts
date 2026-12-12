import { data_list, data_record } from "./validation";
import { validate_symbol } from "./symbols";

export interface Move
{
	from: string; to: string; rule: string; detail?: string;
	substitutions?: { general: string; actual: string }[];
}
export interface Formula { lines: string[]; moves: Move[]; }
export interface ProofState { goal: string; step: string; result: string; remaining: string; uses?: string[]; }
export interface Investigation
{
	drop: string; keep: string[]; before: string; after: string; checks: string[];
	breaks: string; verdict: "counterexample" | "gap" | "survives"; conclusion: string; remains: string;
}
export type Game = "powers-open" | "rational-ray" | "linear-limit";
export interface FocusSpec
{
	id: string; title: string; at?: string; quote?: string;
	formula?: Formula;
	proof?: { known: string[]; steps: ProofState[] };
	condition?: Investigation;
	game?: Game;
}

// Only short inert Markdown, never an evaluator or a model-supplied navigation target.
export function focus_prose(V: unknown, Limit = 1200): string
{
	if(typeof V !== "string" || !V.trim() || V.length > Limit || /!\[|\[\[|\]\s*\(|https?:|obsidian:|<\s*\/?[a-z][^>]*>|\\(?:href|url|style|class|cssId|html\w*|require|includegraphics|newcommand|def)\b/i.test(V.replace(/\$[^$\n]*\$/g, "")) || /\\(?:href|url|style|class|cssId|html\w*|require|includegraphics|newcommand|def)\b/i.test(V)) { throw Error("阅读焦点需要限长的纯文字或公式"); }
	return validate_symbol({ id: "field", symbol: "内容", meaning: V }).meaning;
}
function texts(V: unknown): string[] { return data_list(V, 8, 1).map(T => focus_prose(T, 500)); }

function tex(V: unknown): string
{
	if(typeof V !== "string" || !V.trim() || V.length > 640 || /[$%\r\n&]|\\\\|\\(?:begin|end|tag|label|color|bbox)\b/.test(V)) { throw Error("变换需要不含定界符的单行 TeX"); }
	focus_prose("$" + V + "$");
	let Depth = 0;
	for(const Ch of V.replace(/\\[{}]/g, ""))
	{
		if(Ch === "{") { Depth++; }
		if(Ch === "}" && --Depth < 0) { throw Error("公式括号不配对"); }
	}
	if(Depth !== 0) { throw Error("公式括号不配对"); }
	return V;
}

export function marked_line(Line: string, Part: string): string
{
	const At = Line.indexOf(Part);
	if(At < 0 || At !== Line.lastIndexOf(Part) || /\\[a-zA-Z]*$/.test(Line.slice(0, At)) && /^[a-zA-Z]/.test(Part) || /\\[a-zA-Z]+$/.test(Part) && /^[a-zA-Z]/.test(Line.slice(At + Part.length))) { return Line; }
	return Line.slice(0, At) + "\\boxed{" + Part + "}" + Line.slice(At + Part.length);
}

function formula(V: unknown): Formula
{
	const F = data_record(V, ["lines","moves"]), lines = data_list(F.lines, 9, 2).map(tex);
	const moves = data_list(F.moves, lines.length - 1, lines.length - 1).map((Value, I) =>
	{
		const M = data_record(Value, ["from","to","rule","detail","substitutions"], ["from","to","rule"]);
		const R: Move = { from: tex(M.from), to: tex(M.to), rule: focus_prose(M.rule, 300) };
		if(!lines[I].includes(R.from) || !lines[I + 1].includes(R.to)) { throw Error("变换片段与相邻公式不符"); }
		if("detail" in M) { R.detail = focus_prose(M.detail); }
		if("substitutions" in M)
		{
			R.substitutions = data_list(M.substitutions, 6, 1).map(S =>
			{
				const Pair = data_record(S, ["general","actual"]);
				return { general: tex(Pair.general), actual: tex(Pair.actual) };
			});
		}
		return R;
	});
	return { lines, moves };
}

export function validate_focus(Value: unknown): FocusSpec
{
	const V = data_record(Value, ["id","title","at","quote","formula","proof","condition","game"], ["id","title"]);
	const Name = validate_symbol({ id: V.id, symbol: V.title, meaning: "阅读焦点" });
	const F: FocusSpec = { id: Name.id, title: focus_prose(Name.symbol, 80) };
	for(const K of ["at","quote"] as const)
	{
		if(!(K in V)) { continue; }
		const Q = validate_symbol({ id: "anchor", symbol: "原句", meaning: "定位", quote: V[K] }).quote;
		if(!Q?.trim()) { throw Error("焦点定位不能为空"); }
		F[K] = Q;
	}
	if("formula" in V) { F.formula = formula(V.formula); }
	if("proof" in V)
	{
		const P = data_record(V.proof, ["known","steps"]);
		F.proof = { known: texts(P.known), steps: data_list(P.steps, 10, 1).map(S =>
		{
			const Row = data_record(S, ["goal","step","result","remaining","uses"], ["goal","step","result","remaining"]);
			return { goal: focus_prose(Row.goal), step: focus_prose(Row.step), result: focus_prose(Row.result), remaining: focus_prose(Row.remaining), ...("uses" in Row ? { uses: texts(Row.uses) } : {}) };
		}) };
	}
	if("condition" in V)
	{
		const C = data_record(V.condition, ["drop","keep","before","after","checks","breaks","verdict","conclusion","remains"]);
		if(C.verdict !== "gap" && C.verdict !== "survives" && C.verdict !== "counterexample") { throw Error("条件实验结论类型不支持"); }
		F.condition = { drop: focus_prose(C.drop, 240), keep: texts(C.keep), before: focus_prose(C.before), after: focus_prose(C.after), checks: texts(C.checks), breaks: focus_prose(C.breaks), verdict: C.verdict, conclusion: focus_prose(C.conclusion), remains: focus_prose(C.remains) };
	}
	if("game" in V)
	{
		if(V.game !== "powers-open" && V.game !== "rational-ray" && V.game !== "linear-limit") { throw Error("不支持的量词实验"); }
		F.game = V.game;
	}
	if(!F.quote && !F.formula && !F.proof && !F.condition && !F.game) { throw Error("阅读焦点没有可用操作"); }
	return F;
}

export function challenge(Game: Game, Choice: number)
{
	if(!Number.isFinite(Choice) || Choice <= 0 || Choice > 1000000 || (Game !== "linear-limit" && !Number.isSafeInteger(Choice))) { throw Error(Game === "linear-limit" ? "请输入正数 δ（不超过 1000000）" : "请输入 1 至 1000000 的整数 N"); }
	if(Game === "linear-limit")
	{
		// epsilon = 1, f(x)=2x at x=0. Boundary x=1/2 already violates the strict inequality.
		const Pass = Choice <= 0.5;
		return {
			Pass, Reply: Pass ? "这个 δ 有效：所有允许的点都满足要求。" : "取 $x=1/2$，它在你给的邻域内，但 $|2x|=1$，不满足严格小于。",
			Proof: "若 $0<\\delta\\le 1/2$，则 $0<|x|<\\delta$ 蕴含 $|2x|<2\\delta\\le 1$。反之，若 $\\delta>1/2$，可取 $x=1/2$。一般地，任意 $\\varepsilon>0$ 都可取 $\\delta=\\varepsilon/2$。"
		};
	}
	const Power = Game === "powers-open";
	return {
		Pass: false,
		Reply: Power ? "取 $n=" + Choice + "$，再取 $x=(3/4)^{1/" + Choice + "}$，则 $x^n=3/4>1/2$。" : "取 $n=x=" + Choice + "$，则 $x/(n+x)=1/2$，并未严格小于 $1/2$。",
		Proof: "固定 $\\varepsilon=1/2$。对任意正整数 $N$，取 $n=N$，再取 " + (Power ? "$x=(3/4)^{1/N}\\in[0,1)$，就有 $x^n=3/4$。" : "$x=N\\ge 0$，就有 $x/(n+x)=1/2$。") + "因此不存在对所有 $x$ 通用的 $N$。逐点收敛先固定 $x$，允许 $N$ 依赖于它。"
	};
}
