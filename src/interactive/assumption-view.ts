import type { Application, CheckRow, CheckState } from "./assumptions";
import type { MathLink } from "./math-references";
import type { InteractivePanelOptions } from "./panel";

const states:Record<CheckState,string>={
	cited:"有出处",missing:"缺少依据",unknown:"不确定",failed:"模型判断不满足",
	conflict:"条件冲突",gap:"依据不足",unlocated:"未定位依据",reminder:"常用版本需核对"
};

function describe(Row:CheckRow):string
{
	if(Row.Numeric==="conflict") { return "数值冲突"; }
	return states[Row.State]+(Row.Numeric==="consistent"?" · 数值符合":"");
}

export function render_applications(Root:HTMLElement,Reports:readonly Application[],Options:InteractivePanelOptions)
{
	const Rows=Reports.flatMap(R=>R.Rows);
	const Conflicts=Rows.filter(R=>R.State==="conflict" || R.State==="failed").length;
	const Issues=Rows.filter(R=>R.State!=="cited").length;
	const Details=Root.createEl("details",{cls:"codex-audit"});
	Details.dataset.severity=Conflicts?"conflict":Issues?"missing":"review";
	const Note=Conflicts?Conflicts+" 项冲突":Issues?Issues+" 项待补":Rows.length+" 项有出处，待复核";
	Details.createEl("summary",{text:"条件核对 · "+Note});
	const Problem=Rows.find(R=>R.Local?.State==="conflict")??Rows.find(R=>R.Local?.State==="gap");
	if(Options.Plan==="conditions" && Problem?.Local)
	{
		const Cue=Details.createDiv({cls:"codex-check-cue",text:Problem.Local.Reason});
		Details.querySelector("summary")!.appendChild(Cue);
	}
	Details.addEventListener("toggle",function mount(){
		if(!Details.open || !Options.Active()) { return; }
		Details.removeEventListener("toggle",mount);
		const Source=(Host:HTMLElement,Name:string,Link?:MathLink)=>{
			if(!Link) { Host.createSpan({text:Name});return; }
			const Label=Link.Ref.Page?Name+" · 第 "+Link.Ref.Page+" 页":Name;
			const B=Host.createEl("button",{text:Label,attr:{type:"button"}});
			B.addEventListener("click",()=>{ if(Options.Active()) { void Options.OpenSource(Link.Ref,B); } });
		};
		const line=(Host:HTMLElement,Value:string)=>{
			const Label=Host.createDiv({text:Value,cls:"codex-check-text"});
			// Let the native renderer handle only isolated inline formulas.
			if(!/\$[^$\n]+\$/.test(Value) || /[\[\]\x60]|\\(?:html|href|url|include|require|class|style)\b/i.test(Value)) { return; }
			const Formatted=Root.ownerDocument.createElement("div");
			void Options.Markdown(Value,Formatted).then(()=>{
				if(Options.Active() && Formatted.childNodes.length) { Label.replaceChildren(...Formatted.childNodes); }
			}).catch(()=>{ /* The exact condition remains visible. */ });
		};
		for(const Report of Reports)
		{
			const Group=Details.createDiv({cls:"codex-audit-group"});
			const Header=Group.createDiv({cls:"codex-audit-links"});
			Source(Header,Report.Rule,Report.RuleRef);
			Header.createSpan({text:"用在"});
			Source(Header,Report.Use,Report.UseRef);
			if(Report.Reason) { line(Group,Report.Reason); }
			// Put the first actionable gap above the fold on a narrow screen.
			const Priority=(R:CheckRow)=>R.State==="conflict"||R.State==="failed"?0:R.State==="cited"?2:1;
			for(const R of [...Report.Rows].sort((A,B)=>Priority(A)-Priority(B)))
			{
				const Cell=Group.createDiv({cls:"codex-check"});
				Cell.dataset.state=R.State;
				const Top=Cell.createDiv({cls:"codex-check-state"});
				Top.createSpan({text:describe(R)});
				if(R.Source && R.Source!==Report.UseRef) { Source(Top,R.Source.Label,R.Source); }
				line(Cell,R.Condition);
				if(R.Fact) { line(Cell,R.Fact); }
				if(R.Local && (R.State==="unknown" || R.Local.State!=="unknown" && R.Local.State!=="match"))
				{ Cell.createDiv({cls:"codex-local-result",text:"本地核验："+R.Local.Reason}); }
				if(Options.Check && R.Fact && (R.Local?.Kind!=="unsupported" || /[<>=≤≥≠∈∃∀]/.test(R.Condition)))
				{
					const Check=Top.createEl("button",{text:"改值核对",attr:{type:"button"}});
					Check.addEventListener("click",()=>{ if(Options.Active()) { Options.Check!(R.Condition,R.Fact); } });
				}
			}
			if(Report.Blocked)
			{
				Group.createDiv({text:"这一步暂不列入依据网络。不能据此断言结论为假。",cls:"codex-shelf-note"});
			}
			const Ask=Group.createEl("button",{text:"追问这一步",attr:{type:"button"}});
			Ask.addEventListener("click",()=>{
				if(!Options.Active()) { return; }
				const Targets=Report.Rows.filter(R=>R.State!=="cited");
				const List=(Targets.length?Targets:Report.Rows).map(R=>R.Condition).join("；");
				const Case=Report.Reason?"（"+Report.Reason+"）":"";
				Options.Followup("请核对把「"+Report.Rule+"」用于「"+Report.Use+"」的这一步"+Case+"。逐条对照原文说明："+List+
					"。若缺条件，指出证明断在哪里，并区分这一步失效与结论为假。",Report.Rule);
			});
		}
		if(Rows.some(R=>R.Local)) { Details.createDiv({cls:"codex-shelf-note",text:"本地只核对列出的条件和实标量算式，原文仍需对照。"}); }
	});
}
