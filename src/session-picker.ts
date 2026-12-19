import { Notice } from "obsidian";
import { has_messages, session_choices } from "./session-shelf";
import { ComposerDraftStore } from "./composer-draft";
import { accessible_name, error_text } from "./ui-helpers";
import type { SidebarOwner } from "./view-owner";

export class SessionPicker
{
	private Search: HTMLInputElement;
	private ShowEmpty: HTMLInputElement;
	private Pin: HTMLButtonElement;
	readonly Select: HTMLSelectElement;
	private Last = "";
	private LastIndex: unknown;
	private LastLinks: unknown;
	private Scope = "";
	private Locked = false;
	private Revision = 0;
	private SavedDrafts?: Set<string>;
	private Previous = "";
	constructor(Parent: HTMLElement, private Owner: SidebarOwner, private Details:HTMLDetailsElement|null)
	{
		Details?.addEventListener("toggle",()=>{ if(Details.open) { this.filter(); } });
		const Filter = Parent.createDiv({cls:"codex-session-row codex-session-filter"});
		const Search = this.Search = Filter.createEl("input",{type:"search",attr:{placeholder:"搜索会话或笔记"}});
		accessible_name(Search,"搜索会话标题或笔记路径");
		const All = Filter.createEl("label");
		this.ShowEmpty = All.createEl("input",{type:"checkbox"}); All.createSpan({text:"含空会话"});
		const SessionRow = Parent.createDiv({cls:"codex-session-row"});
		this.Select = SessionRow.createEl("select",{cls:"codex-sessions"});
		accessible_name(this.Select,"最近使用的会话，置顶优先");
		this.Pin = SessionRow.createEl("button",{text:"置顶", type:"button"});
		this.Pin.addEventListener("click",()=>{
			const Shelf = Owner.NoteSessions?.Shelf;
			if(!Shelf || this.Locked || this.Select.value!==Owner.Session.Id) { return; }
			try { Shelf.pin(Owner.Session.Id); Owner.refresh(); }
			catch(E) { new Notice(error_text(E)); }
		});
		this.Select.addEventListener("change",()=>void this.choose(this.Select.value));
		this.ShowEmpty.addEventListener("change",()=>this.filter());
		Search.addEventListener("input",()=>this.filter());
		Search.addEventListener("keydown",E=>{
			if(E.isComposing || E.keyCode===229) { return; }
			if(E.key==="Enter" && Search.value.trim())
			{
				E.preventDefault(); E.stopPropagation();
				const Matches = Array.from(this.Select.options).filter(O=>O.value);
				if(Matches.length===1) { void this.choose(Matches[0].value); }
				else { this.Select.focus(); }
			}
		});
	}
	private async choose(Id: string)
	{
		if(this.Locked || !Id) { return; }
		this.Search.value="";
		try { if(Id!==this.Owner.Session.Id) { await this.Owner.choose_session(Id); } }
		catch(E) { new Notice(error_text(E)); }
		finally { this.filter(); }
	}
	private filter() { this.Last = ""; this.refresh(this.Revision,this.Locked); }
	private check_draft(Id:string):void
	{
		// Old, empty, durable sessions can hold an unsent composer or a failed
		// handoff. Check only this device's slots, never the bodies of chat pages.
		try
		{
			const Store=new ComposerDraftStore(localStorage,this.Scope,Id), Draft=Store.load();
			if(Draft?.Text || Draft?.Quote || Draft?.Context || Store.held().length) { this.SavedDrafts!.add(Id); }
			else { this.SavedDrafts!.delete(Id); }
		}
		catch { this.SavedDrafts!.add(Id); } // Do not hide a slot requiring recovery.
	}
	refresh(Revision: number, Locked: boolean)
	{
		this.Locked = Locked; this.Revision = Revision;
		this.Select.disabled=Locked;
		const {Session,State,NoteSessions:Notes} = this.Owner, Shelf = Notes?.Shelf;
		const Scope = this.Owner.draft_scope?.() ?? "";
		if(this.Scope!==Scope)
		{
			this.Scope=Scope; this.Search.value=""; this.ShowEmpty.checked=false;
			this.SavedDrafts=undefined; this.Previous="";
		}
		if(this.SavedDrafts && this.Previous && this.Previous!==Session.Id) { this.check_draft(this.Previous); }
		this.Previous=Session.Id;
		if(this.Details && !this.Details.open) { return; }
		if(!this.SavedDrafts && Scope)
		{
			this.SavedDrafts=new Set();
			for(const S of State.Sessions) { if(!has_messages(S)) { this.check_draft(S.Id); } }
		}
		const Key = JSON.stringify([Scope,Revision,Session.Id,!!Session.Messages.length,this.Search.value,this.ShowEmpty.checked]);
		const Pinned = Shelf?.Data.Pinned.includes(Session.Id) ?? false;
		if(this.Last!==Key || this.LastIndex!==Shelf?.Data || this.LastLinks!==Notes?.Data)
		{
			this.Last=Key; this.LastIndex=Shelf?.Data; this.LastLinks=Notes?.Data;
			const Choices=session_choices(State,Session,Shelf,Notes?.Data?.Links ?? [],this.Search.value,this.ShowEmpty.checked,this.SavedDrafts);
			this.Select.empty();
			const HasCurrent=Choices.some(C=>C.Id===Session.Id);
			if(!HasCurrent)
			{
				this.Select.createEl("option",{value:"",text:Choices.length ? `选择会话 · ${Choices.length} 项` : "没有匹配的会话",attr:{disabled:""}});
			}
			for(const C of Choices) { this.Select.createEl("option",{text:C.Label,value:C.Id}); }
			this.Select.value=HasCurrent ? Session.Id : "";
			this.Pin.setText(Pinned ? "取消置顶" : "置顶");
			this.Pin.setAttribute("aria-pressed",String(Pinned));
		}
		this.Pin.disabled=Locked || !Shelf || this.Select.value!==Session.Id || !!Shelf.Preview && !Shelf.Data.Drafts.some(D=>D.Id===Session.Id);
	}
}
