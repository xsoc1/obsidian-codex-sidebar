import { App, Component, MarkdownRenderer, Modal, Notice } from "obsidian";
import { as_snapshot, excerpt, pair_choice, validate_pair, type ReadingExcerpt } from "./paired-reading";
import { open_source, source_reference } from "./sources";
import type { ContextSnapshot } from "./prompt";
import { safe_math_markdown } from "./edit/safe-markdown";

type Labeled = { Label:string; E:ReadingExcerpt; Quote?:string };
export class ReadingModal extends Modal
{
	private Renderer = new Component();
	constructor(AppValue:App, private Rows:Labeled[], private Title:string, private Actions?:{Remove?:(Path:string)=>void; Confirm?:()=>void}) { super(AppValue); }
	onOpen(): void
	{
		this.Renderer.load(); this.titleEl.setText(this.Title);
		const Listed=new Set<string>();
		for(const {Label,E,Quote} of this.Rows)
		{
			const Section=this.contentEl.createEl("section",{cls:"codex-paired-excerpt"});
			Section.createEl("h4",{text:Label+" · "+E.Path});
			Section.createEl("small",{text:"第 "+(E.LineStart+1)+"–"+(E.LineEnd+1)+" 行 · 捕获时原文"});
			if(this.Actions?.Remove && Label.startsWith("候选") && !Listed.has(E.Path)) {
				Listed.add(E.Path);
				Section.createEl("button",{text:"移除此文件",attr:{type:"button","aria-label":"移除候选："+E.Path}}).onclick=()=>this.apply(()=>this.Actions!.Remove!(E.Path));
			}
			if(Quote) { Section.createEl("blockquote",{text:Quote}); }
			if(E.Display && E.Display!==Quote) { Section.createEl("blockquote",{text:E.Display}); }
			const Body=Section.createDiv({cls:"markdown-rendered"});
			if(safe_math_markdown(E.Text)) { void MarkdownRenderer.render(this.app,E.Text,Body,E.Path,this.Renderer).catch(()=>Body.setText(E.Text)); }
			else { Body.createEl("pre",{text:E.Text}); }
			const B=Section.createEl("button",{text:"打开当前原文",attr:{type:"button"}});
			B.onclick=()=>{ void open_source(this.app,source_reference(as_snapshot(E))[0]).then(R=>{ this.close(); if(R.Status!=="exact") { new Notice(R.Message); } }).catch(Err=>new Notice(String(Err))); };
		}
		if(this.Actions?.Confirm) { this.contentEl.createEl("button",{text:"使用这段作乙段",cls:"mod-cta",attr:{type:"button"}}).onclick=()=>this.apply(this.Actions!.Confirm!); }
	}
	private apply(Action:()=>void): void { try { Action(); this.close(); } catch(E) { this.close(); new Notice(E instanceof Error?E.message:String(E)); } }
	onClose(): void { this.Renderer.unload(); this.contentEl.empty(); }
}
export function confirm_cached_excerpt(AppValue:App,E:ReadingExcerpt,Confirm:()=>void):void
{
	new ReadingModal(AppValue,[{Label:"最近一次选区",E}],"没有当前选区，使用刚才捕获的这段？",{Confirm}).open();
}
export function preview_pair(AppValue:App, S:ContextSnapshot, Remove?:(Path:string)=>void): void
{
	const P=validate_pair(S); new ReadingModal(AppValue,[{Label:"甲",E:excerpt(S)},...P.Items.map((E,I)=>({Label:P.Mode==="agent"?"候选 B"+(I+1):"乙",E}))],P.Mode==="agent"?"跨文件对读候选":"原文对读",{Remove}).open();
}
export function render_pair_result(AppValue:App, Body:HTMLElement, Card:HTMLElement, S:ContextSnapshot, Answer:string): void
{
	let P; try { P=validate_pair(S); } catch { Card.createDiv({text:"原对读快照无效，不能定位引句"}); return; }
	const Pick=pair_choice(P,Answer), A=excerpt(S), B=typeof Pick==="number"?P.Items[Pick]:undefined;
	// Keep the routing receipt in history and clipboard, not as an unexplained B-number in the prose.
	const Tail=Body.lastElementChild;
	if(P.Mode==="agent" && Pick!==null && Tail?.tagName==="P" && /^对读来源[：:]\s*(?:B[1-6]|无)$/.test(Tail.textContent?.trim() ?? "")) { (Tail as HTMLElement).hidden=true; }
	const rows:Labeled[]=[{Label:"甲",E:A},...(B?[{Label:"乙",E:B}]:[])];
	for(const Link of Body.querySelectorAll<HTMLAnchorElement>("a"))
	{
		const Dest=Link.getAttribute("data-href") ?? Link.getAttribute("href") ?? "";
		const M=/^#pair-(A|B[1-6])$/i.exec(Dest); if(!M) { if(/^#pair-/i.test(Dest)) { Link.replaceWith(...Array.from(Link.childNodes)); } continue; }
		const E=M[1].toUpperCase()==="A"?A:typeof Pick==="number" && M[1].toUpperCase()==="B"+(Pick+1)?B:undefined;
		const Q=Link.textContent?.trim() ?? "";
		if(!E || !Q || !E.Text.includes(Q) || E.Text.indexOf(Q)!==E.Text.lastIndexOf(Q)) { Link.replaceWith(...Array.from(Link.childNodes)); continue; }
		const Btn=Body.ownerDocument.createElement("button"); Btn.type="button"; Btn.className="codex-paired-citation"; Btn.textContent=Q; Btn.setAttribute("aria-label","查看引句："+Q); Btn.onclick=()=>new ReadingModal(AppValue,[{Label:E===A?"甲":"乙",E,Quote:Q}],"引句出处").open(); Link.replaceWith(Btn);
	}
	const Ref=Card.createDiv({cls:"codex-paired-result"});
	if(!B) { Ref.createSpan({text:Pick==="none"?"AI 未选用候选段落":"回答没有给出唯一有效的乙段编号"}); }
	const Btn=Ref.createEl("button",{text:B?"对读原文 · 甲 / 乙":"查看甲段",attr:{type:"button"}}); Btn.onclick=()=>new ReadingModal(AppValue,rows,"本轮对读原文").open();
}
