import { compact, notation } from "../notation";
import { Budget } from "./linear";
import { Scalars } from "./scalars";
import { Logic, logical_goal } from "./logic";
import { Induction } from "./induction";
import { gap, unknown, verified, type Finding, type System } from "./outcome";

export type Stage="input"|"premises"|"base"|"coverage"|"case"|"step"|"target";
interface Line { Text:string; Line:number; }
interface Step extends Line { Branch:boolean; Number?:number; Citations?:number[]; }
interface Request
{
	Assumptions:Line[];
	Goal:Line;
	Steps:Step[];
	Induction:boolean;
}
export interface Trace extends Finding
{
	Stage:Stage; Text:string; Line:number;
	At?:number; Number?:number;
}
export interface Review extends Finding
{
	Rows:Trace[];
	Issue?:Trace;
	Goal?:string;
}

const clean=(Text:string)=>{
	const S=Text.trim().replace(/[。；;]$/,"").trim();
	const Wrapped=/^(\${1,2})([^$]+)\1$/.exec(S);
	return (Wrapped?.[2]??S).trim();
};
function item(Text:string,Line:number):Line
{
	const S=clean(Text);
	if(!S || S.length>320 || /[\x60$\p{Cf}\p{Cc}]/u.test(S) || /\d\s+\d/.test(notation(S))) { throw Error("第 "+Line+" 行需要完整的短算式（至多 320 字）。"); }
	return {Text:S,Line};
}
function read(Body:string,Where:(L:Line)=>void):Request
{
	if(Body.length>4800 || Body.split("\n").length>48) { throw Error("请一次核验不超过 48 行、4800 字的推导。"); }
	const Assumptions:Line[]=[],Steps:Step[]=[];
	let Goal:Line|undefined,Inductive=false,Ordinal=0;
	for(const [I,Line] of Body.replace(/\r\n?/g,"\n").split("\n").entries())
	{
		const Value=Line.trim().replace(/^[-*]\s+/,"").replace(/^\*\*(已知|设|目标|求证|证明|情形|归纳)([：:]?)\*\*/,"$1$2");
		if(!Value) { continue; }
		Where({Line:I+1,Text:Value.slice(0,320)});
		const Given=/^(已知|假设|设|归纳)\s*[:：]\s*(.+)$/.exec(Value);
		if(Given)
		{
			if(Goal || Steps.length || Inductive || Given[1]==="归纳" && Assumptions.length) { throw Error("已知条件须写在目标之前，归纳和普通假设不能混用。"); }
			Inductive=Given[1]==="归纳";
			for(const F of Given[2].split(/(?<!\\)[;；]/)) { Assumptions.push(item(F,I+1)); }
			if(Assumptions.length>12) { throw Error("至多核对十二条前提。"); }
			continue;
		}
		const Target=/^(?:目标|求证|欲证|要证)\s*[:：]\s*(.+)$/.exec(Value);
		if(Target)
		{
			if(Goal || Steps.length) { throw Error("只能在第一步前指定一个目标。"); }
			Goal=item(Target[1],I+1);continue;
		}
		if(!Goal) { throw Error("请先写「目标：」和要证明的式子，前提写在「已知：」后。"); }
		if(/^证明\s*[:：]$/.test(Value) && !Steps.length) { continue; }
		const Case=/^(?:情形|分支)(?:\s*[:：]\s*|\s+)(.+)$/.exec(Value);
		if(Case)
		{
			if(Inductive) { throw Error("递推归纳暂不支持另分情形。"); }
			Steps.push({...item(Case[1],I+1),Branch:true});continue;
		}
		const Count=/^(?:第\s*(\d+)\s*步[：:]?|(\d+)[.、](?!\d))\s*/.exec(Value);
		if(Count && Number(Count[1]??Count[2])!==Ordinal+1) { throw Error("编号须从 1 连续递增，情形标题不计入编号。"); }
		let Text=Value.slice(Count?.[0].length??0);
		const From=/^由\s*(\d+(?:\s*[,、，]\s*\d+)*)\s*(?:得|[:：])\s*/.exec(Text);
		const Citations=From?.[1].split(/[,、，]/).map(Number);
		if(From) { Text=Text.slice(From[0].length); }
		Text=Text.replace(/^(?:故|于是|所以|从而|因此|可得|证明[:：]|结论[:：])\s*/,"");
		Steps.push({...item(Text,I+1),Branch:false,Number:++Ordinal,Citations});
	}
	if(!Goal || !Steps.length || !Ordinal) { throw Error("需要目标和至少一步推导。"); }
	if(Ordinal>24 || Steps.length-Ordinal>6) { throw Error("至多核验 24 步、6 个情形。"); }
	return {Assumptions,Goal,Steps,Induction:Inductive};
}

export function verify_proof(Body:string):Review
{
	const Rows:Trace[]=[];
	let Current:Line={Line:1,Text:""},Stage:Stage="input",At:number|undefined,Goal:string|undefined;
	const record=(Result:Finding,Number?:number):Review|undefined=>{
		const Row={...Current,Stage,...Result,At,Number};
		Rows.push(Row);
		if(Result.State!=="verified") { return {...Result,Rows,Goal,Issue:Row}; }
	};
	try
	{
		const Request=read(Body,L=>{Current=L;});
		const {Assumptions,Steps}=Request;
		Goal=Request.Goal.Text;
		const Cases=Steps.filter(S=>S.Branch);
		let Base:System|undefined,Induct:Induction|undefined;
		if(Request.Induction)
		{
			Stage="base";Current=Assumptions[0];
			Induct=new Induction(Assumptions.map(A=>A.Text),Goal);
			const Issue=record(Induct.base());
			if(Issue) { return Issue; }
		}
		else
		{
			Base=logical_goal(Goal)?new Logic():new Scalars(new Budget(),true);
			Stage="premises";
			for(const A of Assumptions) { Current=A;Base.assume(A.Text); }
			if(Assumptions.length)
			{
				Current={Line:Assumptions[0].Line,Text:Assumptions.map(A=>A.Text).join("；")};
				const Issue=record(Base.consistent());
				if(Issue) { return Issue; }
			}
		}
		const End=(Line:Line)=>compact(Request.Goal.Text)===compact(Line.Text);
		const Common=Base?.branch();
		let Context=Common;
		let Case:Step|undefined;
		const Seen=new Map<number,string>(),Shared=new Map<number,string>();
		for(const [I,S] of Steps.entries())
		{
			Current=S;At=I+1;
			if(S.Branch)
			{
				if(Case && (Steps[I-1].Branch || !End(Steps[I-1])))
				{
					Stage="target";Current=Steps[I-1];At=I;
					return record(gap("上一个情形没有以目标式收尾。"))!;
				}
				if(!Case)
				{
					Stage="coverage";Current={Text:Cases.map(B=>B.Text).join(" 或 "),Line:S.Line};
					const Issue=record(Common!.coverage(Cases.map(B=>B.Text)));
					if(Issue) { return Issue; }
				}
				Stage="case";Current=S;Case=S;
				Seen.clear();for(const [N,V] of Shared) { Seen.set(N,V); }
				Context=Common!.branch();Context.assume(S.Text);
				const Issue=record(Context.consistent());
				if(Issue) { return Issue; }
				continue;
			}
			Stage="step";
			if(S.Citations)
			{
				if(Induct || S.Citations.some(Id=>!Seen.has(Id)))
				{ return record(gap("只能引用前面已经核验、且在当前情形内有效的步骤。"),S.Number)!; }
				// A numbered reason gets only the premises, the local guard and
				// the earlier lines actually cited, never another case's facts.
				const Selected=Base!.branch();
				if(Case) { Selected.assume(Case.Text); }
				for(const Id of S.Citations) { Selected.assume(Seen.get(Id)!); }
				const Finding=Selected.prove(S.Text);
				if(Finding.State!=="verified") { return record(Finding,S.Number)!; }
			}
			const Issue=record(Induct?Induct.prove(S.Text):Context!.prove(S.Text),S.Number);
			if(Issue) { return Issue; }
			Seen.set(S.Number!,S.Text);
			if(!Case) { Shared.set(S.Number!,S.Text); }
		}
		Stage="target";Current=Request.Goal;At=undefined;
		const Last=Steps.at(-1)!;
		const Result=Induct?Induct.finish():Last.Branch || !End(Last)?gap("末步与目标不同。请给出通向目标的最后一步。"):
			verified(Cases.length?"分支覆盖完整，每个情形都得到了目标。":"列出的各步成立，末步与目标一致。");
		return record(Result)??{...Result,Goal,Rows};
	}
	catch(E) { return record(unknown(E))!; }
}
