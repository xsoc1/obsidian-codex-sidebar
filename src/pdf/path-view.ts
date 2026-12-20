import { differences, type NotationPair, type PairRow } from "../math/comparison";
import { relation_kinds } from "../interactive/math-protocol";
import { connections, type NamedItem } from "./book-network";
import { destination, notation_path, type Trail } from "./book-routes";

const labels:Record<PairRow["Relation"],string>={
	left:"仅左侧列出",right:"仅右侧列出",same:"相同",stronger:"左侧更严",weaker:"右侧更严",
	overlap:"范围部分重叠",scope:"量词次序不同",opposite:"陈述相反",disjoint:"范围不相交",unknown:"未判定"
};

export function comparison(Root:HTMLElement,Left:NamedItem,Right:NamedItem,Pair?:NotationPair)
{
	const A=Left.Criteria,B=Right.Criteria;
	if(!A && !B) { return; }
	if(!A || !B)
	{
		Root.createDiv({cls:"codex-shelf-note",text:(A?"右":"左")+"侧还没有核对条件。请在对应教材的「跨书」页记录。"});return;
	}
	const Report=differences(A,B,Pair);
	const Card=Root.createEl("details",{cls:"codex-comparison"});
	Card.open=Report.Rows.some(R=>R.Relation!=="same");
	Card.createEl("summary",{text:"条件对照 · "+Report.Summary});
	const Row=(L:string|undefined,R:string|undefined,Title:string,State:string)=>{
		const Line=Card.createDiv({cls:"codex-comparison-row"});
		Line.dataset.relation=State;
		Line.createSpan({text:Title});
		Line.createDiv({text:L??"—"});
		Line.createDiv({text:R??"—"});
	};
	Row(Left.Volume.Path,Right.Volume.Path,"原文","source");
	if(A.Conclusion||B.Conclusion) { Row(A.Conclusion,B.Conclusion,"结论","claim"); }
	for(const R of Report.Rows) { Row(R.Left,R.Right,labels[R.Relation],R.Relation); }
	Card.createDiv({cls:"codex-shelf-note",text:Report.Consequence??"按所列条件逐项比较，请核对两书中对象和记号的含义。"});
}

export const trail_names={uses:"应用去向",basis:"依据回溯",notation:"记号换译",equivalent:"等价表述",comparison:"仅供对照"};

export function path_view(Root:HTMLElement,T:Trail,Read:(I:NamedItem,Source:HTMLElement)=>void,Move:(I:NamedItem)=>void)
{
	const Last=destination(T);
	const Names=notation_path(T);
	Root.createEl("strong",{text:trail_names[T.Kind]+" · "+T.Steps.length+" 步"});
	if(Names.length)
	{
		Root.createDiv({text:Names.join(" ↔ "),cls:"codex-path-symbols"});
		if(T.Ambiguous) { Root.createDiv({text:"另一路径给出了不同记号，暂不代换条件。",cls:"codex-shelf-note"}); }
	}
	const Steps=Root.createEl("ol",{cls:"codex-path-list"});
	const add=(Item:NamedItem,Step:number,Reason?:string)=>{
		const Row=Steps.createEl("li");
		if(Reason) { Row.createDiv({cls:"codex-path-link",text:Reason}); }
		const Bar=Row.createDiv({cls:"codex-shelf-row"});
		const Page=Bar.createEl("button",{text:Item.Volume.Path,attr:{type:"button"}});
		Page.createSpan({text:Item.Label+" · 第 "+Item.Page+" 页"});
		Page.addEventListener("click",()=>Read(Item,Page));
		const Symbol=Names[Step],Definition=Symbol && Item.Notations?.find(N=>N.symbol===Symbol);
		if(Definition) { Page.createSpan({text:Symbol+"："+Definition.meaning+(Definition.from?" · "+Definition.from:"")}); }
		const Center=Bar.createEl("button",{text:"查关联",attr:{type:"button"}});
		Center.addEventListener("click",()=>Move(Item));
	};
	add(T.Start,0);
	for(const [I,L] of T.Steps.entries())
	{
		const {Edge,Internal}=L.Bridge;
		const Relation=Edge.Kind==="basis"?(L.Forward?"用在":"依据"):connections[Edge.Kind];
		add(L.Item,I+1,Names.length?undefined:Relation+(Internal?.Kind?" · 本书"+relation_kinds[Internal.Kind]:""));
	}
	comparison(Root,T.Start,Last,T.Ambiguous?undefined:T.Notation);
	Root.createDiv({cls:"codex-shelf-note",text:"点击条目查看原页。路径只串联已确认的关系，不会新增关联。"});
}
