import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { runInNewContext } from "node:vm";
import { answer_quote } from "../src/quote";
import type { ChatMessage } from "../src/history";

class Element
{
	Children: Element[] = [];
	Text: string;
	Class: string;
	open = false; isConnected = true; focused = false; scrollTop = 120;
	Events = new Map<string, () => unknown>();
	constructor(public Tag: string, Options: { cls?: string; text?: string } = {}) { this.Text = Options.text ?? ""; this.Class = Options.cls ?? ""; }
	createEl(Tag: string, Options = {}) { const E = new Element(Tag, Options); this.Children.push(E); return E; }
	createDiv(Opts = {}) { return this.createEl("div", Opts); }
	empty() { this.Children = []; }
	addClass(Class: string) { this.Class += " " + Class; }
	closest() { return Scroll; }
	focus() { this.focused = true; }
	all(): Element[] { return [this, ...this.Children.flatMap(E => E.all())]; }
}
const Scroll = new Element("div");
class Component
{
	Cleanups: (() => void)[] = [];
	register(F: () => void) { this.Cleanups.push(F); }
	registerDomEvent(E: Element, Type: string, F: () => void) { E.Events.set(Type, F); this.register(() => E.Events.delete(Type)); }
	load() {}
	unload() { for(const F of this.Cleanups.splice(0).reverse()) { F(); } }
}

const Code = buildSync({ entryPoints: ["src/followup-comparison-modal.ts"], bundle: true, platform: "node", format: "cjs", external: ["obsidian"], write: false }).outputFiles[0].text;
function fixture()
{
	class Modal
	{
		contentEl = new Element("div"); modalEl = new Element("div"); Closed = false;
		onOpen!: () => Promise<void>; onClose!: () => void; done!: Promise<void>;
		constructor() { Dialogs.push(this); }
		setTitle() {} open() { this.done = this.onOpen(); } close() { if(!this.Closed) { this.Closed = true; this.onClose(); } }
	}
	const Dialogs: Modal[] = [], Renders: { Text: string; Path: string }[] = [], Out = { exports: {} as any };
	runInNewContext(Code, { module: Out, exports: Out.exports, queueMicrotask, require: () => ({ Component, Modal, MarkdownRenderer: { render: async (_App: unknown, Text: string, Root: Element, Path: string) => { Renders.push({ Text, Path }); Root.Text = Text; } } }) });
	const Formula = "$$\nx^2=1\n$$", CodeBlock = "~~~test-plugin\nnever execute\n~~~";
	const P: ChatMessage = { Id: "parent", Role: "assistant", TurnId: "original", CompletionStatus: "completed", Phase: "final_answer", Text: "共同起点\n\n先前的说明" };
	const Q = answer_quote("session", P.Id, "说明", P.Text, "completed", { SourcePath: "old/owner.md" });
	const U: ChatMessage = { Id: "user", Role: "user", TurnId: "reply", Text: "为什么？", Quote: Q };
	const A: ChatMessage = { Id: "new", Role: "assistant", TurnId: "reply", CompletionStatus: "completed", Phase: "final_answer", Text: "只在局部答疑出现的文字\n\n## 整合后的完整说明\n\n共同起点\n\n" + Formula + "\n\n" + CodeBlock };
	const Session = { Id: "session", Messages: [P, U, A] }, Root = new Element("details"), Card = new Component();
	const Host = { Session, State: { Sessions: [Session], Sync: { History: { session: { Status: "loaded" } } } }, Busy: false, TurnId: null, ensure_session_history: async (_Id: string) => {} };
	Out.exports.attach_followup_comparison(Root, {}, Card, { ...A }, Host, "new/owner.md", () => Host.Session.Id === "session");
	const Button = Root.Children[0], open = async () => { Button.Events.get("click")!(); const D = Dialogs.at(-1)!; await D.done; return D; };
	return { Root, Card, Button, Dialogs, Renders, Host, P, U, A, Q, open, Formula, CodeBlock };
}

test("dialog renders whole formulas with frozen bases, keeps executable blocks inert and loads unchanged paragraphs on demand", async () =>
{
	const F = fixture(), Saved = JSON.stringify(F.Host.Session); Scroll.scrollTop = 120;
	const D = await F.open(), Nodes = D.contentEl.all();
	assert.equal(F.Button.Text, "对照上次说明");
	assert.deepEqual(F.Renders, [{ Text: "先前的说明", Path: "old/owner.md" }, { Text: F.Formula, Path: "new/owner.md" }]);
	assert.ok(Nodes.some(E => E.Tag === "code" && E.Text === F.CodeBlock));
	const Same = Nodes.find(E => E.Class === "codex-followup-same")!;
	assert.equal(Same.open, false); Same.open = true; Same.Events.get("toggle")!(); Same.Events.get("toggle")!();
	assert.equal(F.Renders.filter(R => R.Text === "共同起点").length, 1);
	const Full = Nodes.find(E => E.Class === "codex-followup-current")!; Full.open = true; Full.Events.get("toggle")!();
	assert.ok(F.Renders.some(R => R.Text.includes("只在局部答疑")));
	Scroll.scrollTop = 5; Nodes.find(E => E.Text === "返回本次回答")!.Events.get("click")!(); await Promise.resolve();
	assert.ok(D.Closed && F.Button.focused); assert.equal(Scroll.scrollTop, 120); assert.equal(JSON.stringify(F.Host.Session), Saved);
});

test("failed history load offers only saved texts; scope switch, changed binding and disposed card never install a stale comparison", async () =>
{
	for(const Case of ["failure", "switch", "rebound", "disposed"])
	{
		const F = fixture(); F.Host.State.Sync.History.session.Status = "unloaded";
		let Release!: () => void, Calls = 0;
		F.Host.ensure_session_history = async Id =>
		{
			assert.equal(Id, "session"); Calls++; await new Promise<void>(Resolve => { Release = Resolve; });
			if(Case === "failure") { throw Error("offline"); }
			F.Host.State.Sync.History.session.Status = "loaded";
		};
		const Done = F.open(); assert.equal(Calls, 1);
		if(Case === "switch") { F.Host.Session = { Id: "other", Messages: [] }; }
		if(Case === "rebound") { F.Q.MessageId = "other-answer"; }
		if(Case === "disposed") { F.Button.isConnected = false; F.Card.unload(); }
		Release(); const D = await Done;
		if(Case === "failure")
		{
			assert.ok(!D.Closed && D.contentEl.all().some(E => E.Text.includes("尚未完整加载")));
			assert.ok(!D.contentEl.all().some(E => E.Class.includes("codex-comparison-side")));
			const Original = D.contentEl.all().find(E => E.Class === "codex-followup-original")!;
			Original.open = true; Original.Events.get("toggle")!(); assert.equal(F.Renders[0].Text, F.Q.SourceText);
		}
		else { assert.equal(D.Closed, true); assert.equal(F.Renders.length, 0); }
	}
});
