import { Component, MarkdownRenderer, Modal, type App } from "obsidian";
import type { ChatMessage } from "./history";
import type { SidebarOwner } from "./view-owner";
import { compare_followup, comparison_quote, type FollowupComparison } from "./followup-comparison";
import { markdown_blocks } from "./markdown-blocks";
import { safe_math_markdown } from "./edit/safe-markdown";

type Owner = Pick<SidebarOwner, "Session" | "State" | "TurnId" | "Busy" | "ensure_session_history">;

function show_text(AppValue: App, Root: HTMLElement, Text: string, Path: string, Render: Component, Active: () => boolean): void
{
	if(!Text) { Root.createEl("p", { text: "没有保存原文。" }); return; }
	// Do not activate embeds, links, checkboxes or plugin code in a historical comparison.
	const raw = (Value: string) => Root.createEl("pre").createEl("code", { text: Value });
	if(Text.length > 100_000) { raw(Text); return; }
	const Blocks = markdown_blocks(Text);
	let Start = -1, End = 0;
	const flush = () =>
	{
		if(Start < 0) { return; }
		const Value = Text.slice(Start, End), El = Root.createDiv({ cls: "markdown-rendered codex-comparison-body" });
		Start = -1;
		void MarkdownRenderer.render(AppValue, Value, El, Path, Render).catch(() =>
		{
			if(Active()) { El.empty(); El.createEl("pre").createEl("code", { text: Value }); }
		});
	};
	for(const Block of Blocks)
	{
		if(!Block.Closed || Block.Kind === "code" || !safe_math_markdown(Block.Text) ||
			/\[\[|!\[|\]\s*[(\[]|`|(?:https?|obsidian|mailto):|\bwww\.|\\(?:url|href|includegraphics)\b|^\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[[^\]]?\]/im.test(Block.Text))
		{
			flush(); raw(Block.Text);
		}
		else { if(Start < 0) { Start = Block.From; } End = Block.To; }
	}
	flush();
}

function show_result(AppValue: App, Body: HTMLElement, Plan: FollowupComparison, NewPath: string, Render: Component, Active: () => boolean): void
{
	const OldPath = Plan.OriginalPath;
	const text = (Root: HTMLElement, Value: string, Path: string) => show_text(AppValue, Root, Value, Path, Render, Active);
	const fold = (Label: string, Value: string, Path: string, Class: string) =>
	{
		const Details = Body.createEl("details", { cls: Class }); Details.createEl("summary", { text: Label });
		let Shown = false;
		Render.registerDomEvent(Details, "toggle", () =>
		{
			if(Active() && Details.open && !Shown) { Shown = true; text(Details, Value, Path); }
		});
	};
	Body.empty();
	if(Plan.Runs)
	{
		const Changes = Plan.Runs.filter(R => R.Kind === "change").length;
		Body.createEl("p", { text: Changes ? "整合正文有 " + Changes + " 处文字变化。" : "两版整合正文的段落相同。" });
		for(const R of Plan.Runs)
		{
			if(R.Kind === "same") { fold("相同段落 · " + R.Count, R.Text, NewPath, "codex-followup-same"); continue; }
			for(const [Label, Value, Path, Class] of [["上次说明", R.Before, OldPath, "before"], ["本次说明", R.After, NewPath, "after"]])
			{
				if(!Value) { continue; }
				const Side = Body.createDiv({ cls: "codex-comparison-side codex-comparison-" + Class });
				Side.createEl("strong", { text: Label }); text(Side, Value, Path);
			}
		}
		Body.createEl("hr");
	}
	else { Body.createEl("p", { text: Plan.Reason + " 可分别阅读两版原文。" }); }
	fold(Plan.OriginalLabel, Plan.Original, OldPath, "codex-followup-original");
	fold("本次回答全文", Plan.Current, NewPath, "codex-followup-current");
}

export function attach_followup_comparison(Chain: HTMLElement, AppValue: App, Card: Component, Reply: ChatMessage, Host: Owner, CurrentPath: string, CurrentCard: () => boolean): void
{
	const activeTurn = () => Host.Busy ? Host.TurnId : null;
	const Bound = comparison_quote(Reply, Host.Session.Messages, activeTurn());
	if(!Bound) { return; }
	const { SessionId: QuotedSession, MessageId: QuotedId, SourceVersion: QuotedVersion } = Bound;
	const Button = Chain.createEl("button", { text: "对照上次说明", attr: { type: "button" } });
	let Dialog: Modal | undefined;
	const current = () => Button.isConnected && CurrentCard();
	Card.register(() => Dialog?.close());
	Card.registerDomEvent(Button, "click", () =>
	{
		if(!current() || Dialog) { return; }
		const SessionId = Host.Session.Id, Popup = new Modal(AppValue), Render = new Component();
		const Scroll = Button.closest<HTMLElement>(".codex-messages"), Top = Scroll?.scrollTop;
		const active = () => Dialog === Popup && current() && Host.Session.Id === SessionId &&
			!Host.State.DeletedSessionIds?.includes(SessionId) && Host.State.Sync?.History?.[SessionId]?.Status !== "deleted";
		Dialog = Popup;
		Popup.modalEl.addClass("codex-link-preview"); Popup.modalEl.addClass("codex-followup-comparison");
		Popup.setTitle("对照上次说明"); Popup.shouldRestoreSelection = false;
		Popup.onOpen = async () =>
		{
			Render.load();
			const Body = Popup.contentEl.createDiv({ cls: "codex-link-preview-body", attr: { tabindex: "0", "aria-label": "两版说明" } });
			const Close = Popup.contentEl.createDiv({ cls: "codex-link-preview-footer" }).createEl("button", { text: "返回本次回答", attr: { type: "button" } });
			Render.registerDomEvent(Close, "click", () => Popup.close());
			let Loaded = Host.State.Sync?.History?.[SessionId]?.Status !== "unloaded";
			if(!Loaded)
			{
				Body.createEl("p", { text: "正在读取本会话的原始记录…", attr: { role: "status" } });
				try { await Host.ensure_session_history(SessionId); Loaded = Host.State.Sync?.History?.[SessionId]?.Status === "loaded"; } catch { /* Use only the turn's saved quote below. */ }
			}
			if(!active()) { if(Dialog === Popup) { Popup.close(); } return; }
			const Deleted = new Set(Host.State.DeletedMessages?.filter(M => M.SessionId === SessionId).map(M => M.MessageId));
			const Session = Deleted.size ? { ...Host.Session, Messages: Host.Session.Messages.filter(M => !Deleted.has(M.Id)) } : Host.Session;
			const Latest = Session.Messages.find(M => M.Id === Reply.Id);
			const Quote = Session.Messages.find(M => M.Role === "user" && M.TurnId === Reply.TurnId)?.Quote;
			const Plan = Quote && Quote.SessionId === QuotedSession && Quote.MessageId === QuotedId && Quote.SourceVersion === QuotedVersion &&
				Latest && Latest.Text === Reply.Text && compare_followup(Session, Host.State.Sessions, Latest, Loaded, activeTurn());
			if(!Plan) { Popup.close(); return; }
			show_result(AppValue, Body, Plan, CurrentPath, Render, active);
		};
		Popup.onClose = () =>
		{
			Dialog = undefined;
			Render.unload(); Popup.contentEl.empty();
			queueMicrotask(() =>
			{
				if(!Dialog && current())
				{
					Button.focus({ preventScroll: true });
					if(Scroll && Top !== undefined) { Scroll.scrollTop = Top; }
				}
			});
		};
		Popup.open();
	});
}
