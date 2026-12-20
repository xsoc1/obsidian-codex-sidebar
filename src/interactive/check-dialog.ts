import {Modal,type App} from "obsidian";
import {ApplicationChecker} from "../math/proof/application";
import {expression,roles} from "../math/expression";
import type {Verdict} from "../math/conditions";
import {step_input} from "./reader-step";

export const verdict_labels:Record<Verdict["State"],string>={
	consistent:"这一步成立",match:"表述相符",conflict:"发现冲突",gap:"还缺条件",unknown:"暂不能判定"
};

const Cases=[
	["临界值","0 ≤ k < 1","k = |1 − 30/15|"],
	["验恒等式","(a+b)² = a² + b²",""],
	["约分","(x²−1)/(x−1) = x+1",""],
	["求导","D_t((1−2t)³) = −6(1−2t)²",""],
	["量词","∀ε>0 ∃N ∀x: P","∀x ∀ε>0 ∃N: P"]
];

// No provider, vault or chat-history handle. A click cannot send a request,
// amend a note, mark an index edge or replace what the reader is typing.
export class CheckDialog extends Modal
{
	constructor(AppValue:App,private Goal:string,private Fact:string,private Closed:()=>void) { super(AppValue); }
	onOpen()
	{
		this.modalEl.addClass("codex-check-dialog");this.setTitle("核验一步");
		const Root=this.contentEl;
		const fields=Root.createDiv({cls:"codex-check-fields"});
		const field=(Name:string,Value:string,Placeholder:string)=>{
			const Label=fields.createEl("label",{text:Name});
			const E=Label.createEl("textarea",{attr:{rows:2,placeholder:Placeholder,spellcheck:"false",autocorrect:"off",autocapitalize:"off"}});
			E.value=Value;return E;
		};
		const Input=!this.Fact && this.Goal?step_input(this.Goal):undefined;
		const Goal=field("算式或所需条件",Input?.Goal??this.Goal,"例如 (x−1)² = x²−2x+1");
		const Given=field("已知条件或取值（可选）",Input?.Given??this.Fact,"例如 x ≠ 1；多个条件用分号分隔");
		const Bar=Root.createDiv({cls:"codex-check-run"});
		const Run=Bar.createEl("button",{cls:"mod-cta",text:"本地核验",attr:{type:"button"}});
		Bar.createSpan({text:"不联网，不保存"});
		const Result=Root.createDiv({cls:"codex-check-output",attr:{role:"status","aria-live":"polite"}});
		const Reset=()=>{ Result.empty();Run.disabled=!Goal.value.trim(); };
		const inspect=()=>{
			Reset();if(Run.disabled) { return; }
			const Report=new ApplicationChecker().check(Goal.value,Given.value);
			Result.dataset.verdict=Report.State;
			const Labels=roles(expression(Goal.value));
			const Structural=Labels.length && Report.State==="unknown" && /min|∑|Σ|max|∥|∀|∃|\\sum/i.test(Goal.value);
			Result.createEl("strong",{text:Structural?"算式结构":verdict_labels[Report.State]});
			if(Labels.length) { Result.createDiv({text:Labels.join(" · "),cls:"codex-step-roles"}); }
			Result.createDiv({text:Structural?"已识别记号，未求解这个问题。":Report.Reason});
		};
		for(const Field of [Goal,Given])
		{
			Field.addEventListener("input",Reset);
			Field.addEventListener("keydown",E=>{
				if(!E.isComposing && (E.ctrlKey || E.metaKey) && E.key==="Enter") { E.preventDefault();inspect(); }
			});
		}
		Run.addEventListener("click",inspect);
		const Samples=Root.createEl("details",{cls:"codex-check-samples"});
		Samples.open=!this.Goal;
		Samples.createEl("summary",{text:"试用示例"});
		const Options=Samples.createDiv();
		for(const [Title,Equation,Condition] of Cases)
		{
			const B=Options.createEl("button",{text:Title,attr:{type:"button"}});
			B.addEventListener("click",()=>{Goal.value=Equation;Given.value=Condition;inspect();});
		}
		Root.createDiv({cls:"codex-shelf-note",text:"仅按实数标量核对有理数、低次多项式和部分条件。不能据此认定整篇证明正确。"});
		Reset();if(this.Goal) { inspect(); }
	}
	onClose() { this.contentEl.empty();this.Closed(); }
}
