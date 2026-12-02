// Load as a disposable native probe plugin. No model, private notes or chat store.
import { Component, MarkdownRenderer, Plugin } from "obsidian";
import { bind_answer_blocks } from "../src/quote";
import { version_of } from "../src/edit/document";
import { source_reference } from "../src/sources";
import { render_interactive } from "../src/interactive/panel";
import { interactive_output } from "../src/interactive/protocol";
import { SidebarLinkPreview } from "../src/sidebar-link-preview";
import type { ContextSnapshot } from "../src/prompt";

export default class Probe extends Plugin
{
	async run()
	{
		const A = "甲题：函数在闭区间上连续。", B = "乙题：函数在开区间内可微。", Full = A + "\n\n" + B, Path = "CodexSidebarQA-" + crypto.randomUUID() + ".md";
		const File = await this.app.vault.create(Path, Full), Owner = new Component(), Preview = new SidebarLinkPreview(this.app), Root = document.createElement("div");
		const SourcePos = Full.indexOf(B), C: ContextSnapshot = { Path, Kind: "选区", Mode: "编辑", Mapping: "源文本", SelectedText: B, Text: B, Selection: { From: SourcePos, To: SourcePos + B.length }, CapturedAt: new Date().toISOString(), Version: await version_of(Full), LineStart: 2, LineEnd: 2, Heading: "", Truncated: false };
		const BodySrc = B + "\n\n现在检查能否使用中值定理。\n\n要得到 $f'(c)=f(1)-f(0)$，还需要端点连续。";
		const Spec = { schemaVersion: 1, plots: [], symbols: [], walkthroughs: [{ id: "p", title: "中值定理", steps: [{ id: "s", symbol: "检查条件", meaning: "需要检查端点连续性。" }], basis: [{ step: "s", at: "现在检查能否使用中值定理。", needs: [{ condition: "$f$ 在开区间可微", sourceQuote: "函数在开区间内可微。" }, { condition: "闭区间连续" }] }] }] };
		const Answer = BodySrc + "\n\n```codex-ui\n" + JSON.stringify(Spec) + "\n```";
		document.body.append(Root); Root.className = "codex-sidebar"; Root.style.cssText = "position:fixed;left:-10000px;top:0;width:340px";
		const Body = Root.createDiv({ cls: "codex-message-body markdown-rendered" }), Status = () => document.querySelector(".codex-link-preview .codex-link-preview-body");
		const assert = (V: unknown, Name: string) => { if(!V) { throw Error(Name); } };
		let Active = true;
		try
		{
			Owner.load();
			await MarkdownRenderer.render(this.app, Answer, Body, Path, Owner);
			bind_answer_blocks(Body, Answer);
			const Dispose = await render_interactive(Root, Body, Answer, interactive_output(Answer, true), {
				Scope: "native", MessageId: "m", SessionId: "qa", Contexts: [C], Sources: source_reference(C),
				Storage: { getItem: () => null, setItem: () => {} }, Active: () => Active,
				Markdown: (T, E) => MarkdownRenderer.render(this.app, T, E, Path, Owner),
				OpenSource: async (Ref, Btn) => { Preview.source(Ref, Btn); return ""; },
				Followup: () => { throw Error("Unexpected inference"); }, Copy: async () => {}
			}); Owner.register(Dispose);
			const At = [...Body.querySelectorAll("details")].find(E => E.firstChild?.textContent === "这一步的依据")!;
			assert(At && !At.open && At.previousElementSibling?.textContent?.includes("现在检查"), "step anchor");
			assert(!At.querySelector("mjx-container"), "closed condition was eagerly typeset");
			const Reverse = [...Body.querySelectorAll("details")].find(E => E.firstChild?.textContent === "这个条件用在哪里")!;
			Reverse.querySelector("summary")!.click(); Reverse.querySelector("button")!.click();
			assert(At.open && document.activeElement === At.querySelector("summary"), "reverse focus");
			for(let I = 0; I < 40 && !At.querySelector("mjx-container"); I++) { await new Promise(R => setTimeout(R, 50)); }
			assert(At.querySelector("mjx-container"), "open condition did not typeset");
			assert(At.querySelectorAll("button").length === 1 && At.textContent?.includes("未提供这项条件的依据"), "missing condition");
			const Trigger = At.querySelector("button")!; Trigger.focus(); Trigger.click();
			for(let I = 0; I < 40 && !Status()?.textContent?.includes(B); I++) { await new Promise(R => setTimeout(R, 50)); }
			assert(Status()?.textContent?.includes(B) && !Status()?.textContent?.includes(A), "current question source");
			Preview.close(); await new Promise(R => setTimeout(R, 100)); assert(document.activeElement === Trigger, "source return focus");
			Reverse.open = false;
			return { native: true, sourceAndReturn: true, reverse: true, missing: true, math: !!Body.querySelector("mjx-container"), html: Body.innerHTML.split('<pre')[0] };
		}
		finally
		{
			Active = false; Preview.close(); Owner.unload(); Root.remove();
			if(this.app.vault.getFileByPath(Path) === File && await this.app.vault.read(File) === Full) { await this.app.vault.delete(File); }
		}
	}
}
