import { compact, format_order, notation, quantified } from "./notation";

export type Loss="二次误差最小化"|"绝对偏差最小化"|"最大误差最小化";
export interface Shape
{
	Loss?:Loss;
	Penalty?:"一范数惩罚"|"二次正则化";
	Variables:string[];
	Indices:string[];
	Weights:string[];
	Domain:string[];
	Quantifiers:string;
	Scope?:"逐点收敛"|"一致收敛"|"逐点连续"|"一致连续";
	Tags:string[];
}

const plain=(Text:string)=>compact(Text)
	.replace(/\\(?:argmin|operatorname\{argmin\}|mathrm\{argmin\})/g,"min")
	.replace(/\\arg(?=min)|\\limits/g,"")
	.replace(/Σ(?=[_{(\w]|[α-ω∣|])/gu,"∑")
	.replace(/([∑])ᵢ/g,"$1_i").replace(/\|\|/g,"∥")
	.replace(/\^\{2\}/g,"^2").replace(/_\{([a-zA-Zα-ω∞])\}/g,"_$1")
	.replace(/\\(?:langle|rangle)/g,"");
const unique=(V:string[])=>[...new Set(V)].slice(0,8);

function loss(S:string):Loss|undefined
{
	const Objective=/min(?=[_∑∥|{(a-z])|argmin|最小|最优|最少|拟合|最佳|least|回归/.test(S);
	const Residual=/误差|偏差|偏离|残差|损失|差值|距离|拟合|error|deviation|residual/.test(S);
	const Worst=/切比雪夫逼近|一致最佳逼近|最佳一致逼近|最坏误差|最大误差最小|uniformapproximation|minimax/.test(S);
	const Max=/max|(?<!lim)sup|无穷范数|∥_?∞|最大(?:绝对)?(?:误差|偏差)/.test(S);
	const Sum=/∑|求和|之和|总和/.test(S);
	const Bars=/\|[^|∥]{1,64}\|/.test(S);
	const Abs=/最小绝对(?:误差|偏差)|绝对(?:值|误差|偏差|损失)|一范数|1范数|leastabsolute|leastsabsolute|l1(?:损失|拟合|回归)|∥_?1(?!\d)/.test(S);
	const Sq=/平方|二次|二范数|2范数|\^2|squared|quadratic|∥_?2/.test(S);
	if(Worst || Max && Objective && (Bars || Residual || /∥/.test(S))) { return "最大误差最小化"; }
	if(Abs && (Objective || Residual) || Sum && Bars && (Objective||Residual) && !/\|\^2/.test(S)) { return "绝对偏差最小化"; }
	if(/最小(?:二乘|平方法|平方)|least[-–—]?squares?|l2(?:拟合|损失|回归)|平方损失|残差平方和/.test(S) ||
		Sq && (Sum || Residual || /∥[^∥]{1,64}-[^∥]{1,64}∥/.test(S)) && Objective ||
		/最佳逼近|最优逼近|最近点|bestapproximation/.test(S) && /正交投影|orthogonalprojection|内积|欧氏|hilbert/.test(S)) { return "二次误差最小化"; }
}

// Extract only visible roles. A free letter is not necessarily a parameter,
// and the location of a theorem is never inferred from a variable name.
export function expression(Text:string):Shape
{
	const Input=Text.slice(0,1800),S=plain(Input);
	const Lower=S.toLowerCase();
	const Regular=/(?:\+|加上?|添加|加入)(?:λ|α|β)\*?(?:∥|\||∑)/i.exec(S);
	const Cost=Regular?Lower.slice(0,Regular.index):Lower;
	const Tail=Regular?Lower.slice(Regular.index):Lower;
	const Penalty=/岭回归|二次正则|平方惩罚|ridge(?:regression)?/.test(Lower) || Regular&&/∥_?2\^2|\^2/.test(Tail)?"二次正则化":
		/套索回归|一范数惩罚|lasso/.test(Lower) || Regular&&/∥_?1|\|[^|]+\|/.test(Tail)?"一范数惩罚":undefined;
	const Loss=loss(Cost.replace(/(?:一范数|二次|平方)(?:正则化?|惩罚)/g,""));
	const Tags:string[]=[];
	if(Penalty) { Tags.push(Penalty); }
	if(Loss) { Tags.push(Loss); }
	const Variables=unique([...S.matchAll(/(?:min|max)_(?:\{([a-zA-Zα-ωΑ-Ω_,]+)(?:∈[^}]*)?\}|([a-zA-Zα-ωΑ-Ω]))/g)]
		.filter(M=>M[0].startsWith("min") || !Lower.includes("min"))
		.flatMap(M=>(M[1]??M[2]).split(",")));
	const Indices=unique([...S.matchAll(/(?:∑|max|sup)_\{?([a-zA-Zα-ω])(?:[=∈]|(?!\d))/g)]
		.filter(M=>M[0].startsWith("∑") || /min|拟合/.test(Lower)).map(M=>M[1]));
	if(!Indices.length && S.includes("∑"))
	{
		const Subscripts=unique([...S.matchAll(/_([ijkmn])|([ᵢⱼ])/g)].map(M=>M[1]??(M[2]==="ᵢ"?"i":"j")));
		if(Subscripts.length===1) { Indices.push(Subscripts[0]); }
	}
	const Weights=unique([...S.matchAll(/(?:w|ω|ρ)_(?:[a-z]|[0-9]+)|[wωρ]ᵢ/g)].map(M=>M[0]));
	const Domain=unique([...S.matchAll(/(?:[+-]?\d+(?:[./]\d+)?[<≤>≥])?[a-zA-Zα-ωΑ-Ω](?:_\d+)?(?:∈(?:ℝ|[[(][^)\]]{1,30}[\])])|[<≤>≥≠][+-]?\d+(?:[./]\d+)?)/g)].map(M=>M[0]));
	if(Weights.length && Loss) { Tags.push("加权"+Loss); }
	const Quant=notation(Input).match(/[∀∃][^\n。；]*/u)?.[0]??"";
	const {Order}=quantified(Quant);
	const Quantifiers=format_order(Order);
	const Point=Order.findIndex(Q=>Q.Kind==="∀" && !["ε","n"].includes(Q.Variable));
	const Choice=Order.findIndex(Q=>Q.Kind==="∃");
	const Scale=Order[Choice]?.Variable;
	const Scope=Point>=0 && Choice>=0 && Order.some(Q=>Q.Variable==="ε")?
		Scale==="N"?(Point<Choice?"逐点收敛":"一致收敛"):Scale==="δ"?(Point<Choice?"逐点连续":"一致连续"):undefined:undefined;
	if(Scope) { Tags.push(Scope); }
	for(const D of Domain) { if(Variables.includes(D[0])) { Tags.push("约束："+D.slice(1)); } }
	return {Loss,Penalty,Variables,Indices,Weights,Domain,Quantifiers,Scope,Tags};
}

export function roles(Shape:Shape)
{
	const Parts:string[]=[];
	for(const [Title,Values] of [["优化变量",Shape.Variables],["指标",Shape.Indices],["权重",Shape.Weights],["范围",Shape.Domain]] as const)
	{
		if(Values.length) { Parts.push(Title+" "+Values.join("、")); }
	}
	if(Shape.Quantifiers) { Parts.push(Shape.Quantifiers); }
	return [...new Set([Shape.Loss,Shape.Penalty,Shape.Scope,...Parts].filter((V):V is string=>!!V))];
}
