import { neighbours, type Dependency, type DependencyGraph } from "./dependencies";
import type { MathLink } from "./math-references";
import { accessible_name } from "../ui-helpers";
import { relation_kinds } from "./math-protocol";
import { basis_tree, type ReadingPlan } from "./reading-plan";

export interface NetworkEntry { Id:string; Label:string; Place:string; Hint?:string; }
export interface NetworkActions
{
	Open(Id:string,Trigger:HTMLElement):void;
	Review?(Root:HTMLElement,Edge:Dependency):void;
}

// Only one neighbourhood is drawn, so a diamond, a cycle, or a long chain
// never requires shrinking the labels. All nodes stay directly selectable.
export function render_network(Parent:HTMLElement,Entries:NetworkEntry[],Edges:readonly Dependency[],Actions:NetworkActions,Start?:string)
{
	const ById=new Map(Entries.map(E=>[E.Id,E]));
	const Degree=new Map<string,number>();
	for(const E of Edges)
	{
		for(const Id of [E.From,E.To]) { Degree.set(Id,(Degree.get(Id)??0)+1); }
	}
	const Nodes=Entries.filter(E=>Degree.has(E.Id));
	if(!Nodes.length) { return; }
	const Root=Parent.createDiv({cls:"codex-network"});
	const Bar=Root.createDiv({cls:"codex-network-bar"});
	const Picker=Bar.createEl("select");
	accessible_name(Picker,"当前数学条目");
	for(const N of Nodes) { Picker.createEl("option",{value:N.Id,text:N.Label+(N.Place?" · "+N.Place:"")}); }
	const Source=Bar.createEl("button",{text:"看原文",attr:{type:"button"}});
	Source.addEventListener("click",()=>Actions.Open(Picker.value,Source));
	const Body=Root.createDiv({cls:"codex-network-flow"});
	const Select=(Id:string,Focus=false)=>{
		Picker.value=Id;
		Body.empty();
		const {Bases,Uses}=neighbours(Edges,Id);
		const Draw=(Group:Dependency[],Incoming:boolean)=>{
			if(!Group.length) { return; }
			const Column=Body.createDiv({cls:"codex-network-side"});
			Column.createDiv({text:Incoming?"用到的依据":"用在何处",cls:"codex-network-label"});
			const Items=Column.createDiv({cls:"codex-network-items"});
			for(const E of Group)
			{
				const Other=ById.get(Incoming?E.From:E.To);
				if(!Other) { continue; }
				const Row=Items.createDiv({cls:"codex-network-item"});
				const Button=Row.createEl("button",{attr:{type:"button"}});
				Button.createSpan({text:Other.Label});
				const Info=[E.Kind && relation_kinds[E.Kind],Other.Place].filter(Boolean).join(" · ");
				if(Info) { Button.createSpan({text:Info,cls:"codex-network-place"}); }
				Button.addEventListener("click",()=>Select(Other.Id,true));
				Actions.Review?.(Row,E);
			}
		};
		Draw(Bases,true);
		const Middle=Body.createDiv({cls:"codex-network-node"});
		if(Bases.length) { Middle.createSpan({text:"↓",attr:{"aria-hidden":"true"}}); }
		const Center=ById.get(Id)!;
		Middle.createEl("strong",{text:Center.Label});
		if(Center.Hint) { Middle.createSpan({text:Center.Hint,cls:"codex-network-place"}); }
		if(Uses.length) { Middle.createSpan({text:"↓",attr:{"aria-hidden":"true"}}); }
		Draw(Uses,false);
		const Reasons=[...new Set([...Bases,...Uses].map(E=>E.Evidence).filter((T):T is string=>!!T))];
		if(Reasons.length)
		{
			const Basis=Body.createEl("details",{cls:"codex-network-basis"});
			Basis.createEl("summary",{text:"回答中的依据句"});
			for(const S of Reasons) { Basis.createDiv({text:S}); }
		}
		if(Focus) { Picker.focus({preventScroll:true}); }
	};
	Picker.addEventListener("change",()=>Select(Picker.value));
	const First=Nodes.reduce((A,B)=>Degree.get(A.Id)!>=Degree.get(B.Id)!?A:B);
	Select(Start && Degree.has(Start) ? Start : First.Id);
}

export function answer_network(Parent:HTMLElement, Graph:DependencyGraph, Open:(Link:MathLink,Trigger:HTMLElement)=>void,Plan?:ReadingPlan)
{
	const {Links,Edges}=Graph;
	const Ids=new Set(Edges.flatMap(E=>[E.From,E.To]));
	const Details=Parent.createEl("details",{cls:"codex-answer-network"});
	const Tree=Edges.length>=2 && Edges.length<=64?basis_tree(Edges):[];
	const Primary=Plan==="tree" && Tree.length>0;
	Details.createEl("summary",{text:(Primary?"依据树":"依据网络")+" · "+Ids.size+" 项"});
	if(Primary) { Parent.querySelector(".codex-interactive")?.before(Details); }
	const Show=()=>{
		if(!Details.open) { return; }
		Details.removeEventListener("toggle",Show);
		const Entries=[...Links.values()].map(({Label,Ref,Span,Owner,Concept})=>({Id:Label,Label,
			Hint:[Owner && "所属："+Owner,Concept?.aliases?.[0]??Concept?.terms?.[0]].filter(Boolean).join(" · "),
			Place:Ref.Page?"第 "+Ref.Page+(Span?"–"+Span.at(-1)!.Page:"")+" 页":Ref.LineStart!=null?"第 "+(Ref.LineStart+1)+" 行":""}));
		const Render=(Host:HTMLElement)=>render_network(Host,Entries,Edges,{Open:(Id,B)=>Open(Links.get(Id)!,B)});
		if(!Tree.length) { Render(Details);return; }
		const Toggle=Details.createEl("button",{attr:{type:"button"}});
		const Content=Details.createDiv();
		let TreeMode=Primary;
		const Draw=()=>{
			Content.empty();Toggle.setText(TreeMode?"逐点查看":"按依据展开");
			if(!TreeMode) { Render(Content);return; }
			const List=Content.createEl("ol",{cls:"codex-basis-tree"});
			for(const T of Tree)
			{
				const Item=Links.get(T.Name);
				if(!Item) { continue; }
				const Entry=List.createEl("li");
				Entry.style.paddingInlineStart=Math.min(T.Depth,5)*12+"px";
				const B=Entry.createEl("button",{attr:{type:"button"}});
				const Label=T.Via?.Kind?relation_kinds[T.Via.Kind]:T.Depth?"依据":"结论";
				B.createSpan({text:Label+(T.Repeat?" · 已列":"")});
				B.createSpan({text:T.Name+(Item.Ref.Page?" · 第 "+Item.Ref.Page+" 页":"")});
				B.addEventListener("click",()=>Open(Item,B));
			}
		};
		Toggle.addEventListener("click",()=>{TreeMode=!TreeMode;Draw();});
		Draw();
	};
	Details.addEventListener("toggle",Show);
}
