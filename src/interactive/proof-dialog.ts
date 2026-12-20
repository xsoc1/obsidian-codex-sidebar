import { Modal, type App } from "obsidian";
import { proof_input } from "../math/proof/markdown";
import { verify_proof, type Trace, type Stage, type Review } from "../math/proof/review";
import { accessible_name } from "../ui-helpers";

const Examples=[
	["漏掉零点","目标：|x|≥0\n情形 x>0\n|x|=x\n|x|≥0\n情形 x<0\n|x|=-x\n|x|≥0"],
	["误差估计","已知：ε>0；|x|<ε/2；|y|<ε/2\n目标：|x+y|<ε\n-ε/2<x<ε/2\n-ε/2<y<ε/2\n-ε<x+y<ε\n|x+y|<ε"],
	["除数为零","已知：x≥1\n目标：(x²-1)/(x-1)=x+1\nx²-1=(x-1)(x+1)\n(x²-1)/(x-1)=x+1"],
	["两个见证","已知：∃x:P(x)；∃x:Q(x)\n目标：∃x:P(x)∧Q(x)\n∃x:P(x)∨Q(x)\n∃x:P(x)∧Q(x)"],
	["平方和归纳","归纳：S(1)=1；S(n+1)=S(n)+(n+1)^2\n目标：S(n)=n(n+1)(2n+1)/6\nS(n+1)=n(n+1)(2n+1)/6+(n+1)^2\nS(n+1)=(n+1)(n+2)(2n+3)/6"]
];
const Labels:Record<Stage,string>={input:"格式",premises:"已知条件",base:"归纳起点",coverage:"分支覆盖",case:"情形",step:"推导",target:"最终目标"};
function label(Row:Trace)
{
	return Row.Stage==="step" && Row.Number?"第 "+Row.Number+" 步":Labels[Row.Stage];
}
function title(R:Review)
{
	if(!R.Issue) { return "按所列前提，推导成立"; }
	const Issue=R.Issue;
	if(Issue.Stage==="coverage" && R.Witness) { return "漏掉了一种情形"; }
	if(Issue.Stage==="premises" && R.State==="conflict") { return "已知条件互相矛盾"; }
	const S=R.State==="conflict"?"不成立":R.State==="gap"?"依据不足":"尚未核验";
	return label(Issue)+" · "+S;
}

export class ProofDialog extends Modal
{
	constructor(AppValue:App,private Initial:string,private Origin:string,private Closed:()=>void) { super(AppValue); }

	onOpen()
	{
		this.setTitle("核验推导");
		this.modalEl.addClass("codex-proof-dialog");
		const Root=this.contentEl;
		const Top=Root.createDiv({cls:"codex-proof-tools"});
		const ExamplesMenu=Top.createEl("select");
		accessible_name(ExamplesMenu,"载入推导示例");
		ExamplesMenu.createEl("option",{value:"",text:"载入示例…"});
		for(const [I,[Name]] of Examples.entries()) { ExamplesMenu.createEl("option",{value:String(I),text:Name}); }
		const Confirm=Top.createDiv({cls:"codex-proof-replace"});
		const Help=Top.createEl("details");
		Help.createEl("summary",{text:"写法与范围"});
		const Guide=Help.createDiv();
		Guide.createEl("p",{text:"已知条件用分号隔开。先写目标，再每行写一个关系式，末行重复目标。也可以直接粘贴一串等式。"});
		Guide.createEl("p",{text:"实数用小写字母。可写单独的「情形 x>0」分支。逻辑命题用大写字母，支持非空论域的单层一元量词。归纳限多项式递推。"});
		Guide.createEl("p",{text:"最多 24 步。只检查列出的关系，不替你确认原题、引用或未写出的论据。"});
		const Label=Root.createEl("label",{cls:"codex-proof-input",text:this.Origin});
		const Field=Label.createEl("textarea",{attr:{rows:7,placeholder:"已知：x>0；y>x\n目标：xy>x²\ny-x>0\nx(y-x)>0\nxy>x²",
			spellcheck:"false",autocapitalize:"off",autocorrect:"off"}});
		Field.value=this.Initial.length<=4800?proof_input(this.Initial):"";
		const Bar=Root.createDiv({cls:"codex-proof-tools"});
		const Run=Bar.createEl("button",{text:"逐步核验",cls:"mod-cta",attr:{type:"button"}});
		const Privacy=Bar.createSpan({text:"仅本机 · 不保存"});
		const Summary=Root.createDiv({cls:"codex-proof-summary",attr:{role:"status","aria-live":"polite"}});
		const Trace=Root.createDiv({cls:"codex-proof-trace"});
		const reset=()=>{
			Summary.empty();Trace.empty();Confirm.empty();Run.disabled=!Field.value.trim();delete Summary.dataset.verdict;
			Privacy.setText("仅本机 · 不保存");
		};
		const select=(Row:Trace)=>{
			const Content=Field.value.split("\n");
			const Start=Content.slice(0,Row.Line-1).reduce((N,L)=>N+L.length+1,0);
			Field.focus();
			Field.setSelectionRange(Start,Start+(Content[Row.Line-1]??"").length);
			const Height=parseFloat(Field.ownerDocument.defaultView!.getComputedStyle(Field).lineHeight);
			if(Number.isFinite(Height)) { Field.scrollTop=Math.max(0,(Row.Line-3)*Height); }
		};
		const inspect=()=>{
			reset();
			if(Run.disabled) { return; }
			const Source=proof_input(Field.value);
			if(Source!==Field.value.trim())
			{
				Field.value=Source;
				Privacy.setText("已展开为逐行核验");
			}
			const R=verify_proof(Field.value);
			Summary.dataset.verdict=R.State;
			Summary.createEl("strong",{text:title(R)});
			if(R.Issue?.Stage==="step") { Summary.createDiv({text:R.Issue.Text,cls:"codex-proof-fault"}); }
			if(!R.Witness || R.Issue?.Stage!=="coverage") { Summary.createDiv({text:R.Reason}); }
			if(R.Witness) { Summary.createDiv({cls:"codex-proof-witness",text:(R.Issue?.Stage==="coverage"?"未覆盖：":"反例：")+R.Witness}); }
			if(R.Issue)
			{
				const Point=R.Issue;
				const B=Summary.createEl("button",{text:"定位第 "+Point.Line+" 行",attr:{type:"button"}});
				B.addEventListener("click",()=>select(Point));
			}
			if(!R.Rows.length || R.Issue?.Stage==="input") { return; }
			const Count=R.Rows.filter(T=>T.Stage==="step"&&T.State==="verified").length;
			if(!Count) { return; }
			const Steps=Trace.createEl("details");
			Steps.createEl("summary",{text:"查看依据 · 已核对 "+Count+" 步"});
			for(const Row of R.Rows)
			{
				const B=Steps.createEl("button",{attr:{type:"button"}});
				B.createSpan({text:label(Row)+" · "+Row.Text});
				B.createSpan({text:Row.Reason});
				B.addEventListener("click",()=>select(Row));
			}
		};
		let Example="";
		ExamplesMenu.addEventListener("change",()=>{
			const Option=ExamplesMenu.value;ExamplesMenu.value="";
			if(!Option) { return; }
			const [Name,Text]=Examples[Number(Option)];
			const load=()=>{
				Field.value=Example=Text;Help.open=false;
				Label.firstChild!.textContent="示例 · "+Name;
				inspect();
			};
			if(!Field.value.trim() || Field.value===Example) { load();return; }
			Confirm.empty();
			const Replace=Confirm.createEl("button",{text:"用「"+Name+"」替换",attr:{type:"button"}});
			Replace.addEventListener("click",load);
			Confirm.createEl("button",{text:"取消",attr:{type:"button"}}).addEventListener("click",()=>Confirm.empty());
		});
		Field.addEventListener("input",reset);
		Field.addEventListener("keydown",E=>{
			if(!E.isComposing && E.key==="Enter" && (E.ctrlKey||E.metaKey)) { E.preventDefault();inspect(); }
		});
		Run.addEventListener("click",inspect);
		reset();
		if(this.Initial.length>4800) { Summary.createDiv({text:"所选内容超过 4800 字，请选较短的一段。"}); }
	}
	onClose() { this.contentEl.empty();this.Closed(); }
}
