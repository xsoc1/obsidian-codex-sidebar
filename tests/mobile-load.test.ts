import { test } from "node:test";
import { answer_quote } from "../src/quote";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { runInNewContext } from "node:vm";
import { webcrypto, randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { jpeg_info } from "../src/pdf/types";
import { version_of } from "../src/edit/document";
import { IDBFactory } from "fake-indexeddb";
import { open_edit_store } from "../src/edit/database";
import { session_stamp } from "../src/sessions";
import { EventEmitter } from "node:events";
import * as PathApi from "node:path";
import * as DecoderApi from "node:string_decoder";
import { ApiKeyEndpoint } from "../src/api-auth";
import { DefaultInstructions, V017DefaultInstructions, V020DefaultInstructions, ManagedInstructions } from "../src/prompt";

test("compiled mobile API sends one managed policy after custom text and snapshot restrictions", async () =>
{
	const Requests: any[] = [], F = await mobile_fixture(async Params =>
	{
		if(Params.method === "GET") { return { status: 200, json: { data: [{ id: "fixture-policy" }] } }; }
		Requests.push(JSON.parse(Params.body));
		return { status: 200, json: { id: "policy-receipt", choices: [{ finish_reason: "stop", message: { content: "original answer" } }] } };
	}), P = F.Instance;
	try
	{
		await P.start_backend({ Kind: "api", Provider: "compatible", Base: "https://fixture.invalid/v1", Model: "fixture-policy", Stream: "buffered", HistoryTools: false }, "fixture-policy-key");
		const PrefixLength = DefaultInstructions.length - ("\n\n" + ManagedInstructions).length;
		const Tails = [V017DefaultInstructions.slice(PrefixLength), V020DefaultInstructions.slice(PrefixLength), "\n\n" + ManagedInstructions];
		for(const Tail of Tails)
		{
			P.State.Settings.Instructions = "Original custom wording." + Tail;
			assert.equal(await P.send_message("original short question", null), true);
			for(let I = 0; I < 400 && (P.Busy || P.BackendSaveBlocked || P.Session.Messages.at(-1)?.CompletionStatus !== "completed"); I++) { await new Promise(R => setTimeout(R, 5)); }
			const System = Requests.at(-1).messages.find((M: any) => ["system", "developer"].includes(M.role))?.content;
			assert.equal(typeof System, "string"); assert.equal(System.split("automatic-v1").length - 1, 1); assert.equal(System.split("可选交互答案 (codex-ui v1)").length - 1, 1);
			assert.equal(System.split("数学表达规则 v2").length - 1, 1);
			assert.ok(!System.includes("数学表达规则 v1"));
			assert.ok(System.indexOf("Original custom wording.") < System.indexOf("本轮由 Obsidian 侧栏的快照模式发出"));
		}
		assert.equal(Requests.length, Tails.length);
	}
	finally { P.onunload(); }
});

test("message tombstones survive stale snapshots, late stream frames and restart without deleting the same ID in another branch", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance; P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	let SessionId = "";
	try
	{
		await P.ensure_connection(); SessionId = P.Session.Id; P.Session.ThreadId = "original-deleted-thread";
		const Source = { Id: "kept-question", Role: "user", Text: "original question", Prompt: "original $x$", TurnId: "original-deleted-turn" }, Reply = { Id: "deleted-answer", Role: "assistant", Text: "old proof", TurnId: "original-deleted-turn" };
		P.Session.Messages.push(Source, Reply); P.State.Sessions.push({ Id: "independent-branch", Title: "branch", ParentId: SessionId, ThreadId: null, Messages: [structuredClone(Reply)] });
		const Stale = structuredClone(P.State); P.State.DeletedMessages = [{ SessionId, MessageId: Reply.Id }]; P.merge_restored(Stale);
		assert.deepEqual([...P.Session.Messages.map((M: any) => M.Id)], [Source.Id]);
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-deleted-thread", itemId: Reply.Id, turnId: Source.TurnId, delta: "late" } });
		P.handle_message({ method: "bridge/message-updated", params: { threadId: "original-deleted-thread", sessionId: SessionId, message: { ...Reply, Text: "late full proof", SyncVersion: { Origin: "scope", Revision: 9, Digest: "late" } } } });
		assert.equal(P.Session.Messages.some((M: any) => M.Id === Reply.Id), false); assert.equal(P.State.Sessions.find((S: any) => S.Id === "independent-branch").Messages[0].Text, "old proof");
		await P.persist(false);
	}
	finally { P.onunload(); }
	const R = await mobile_fixture(bootstrap_http(), { Files: F.Files, Local: F.Local });
	try { assert.equal(R.Instance.State.Sessions.find((S: any) => S.Id === SessionId).Messages.some((M: any) => M.Id === "deleted-answer"), false); assert.equal(R.Instance.State.Sessions.find((S: any) => S.Id === "independent-branch").Messages.length, 1); }
	finally { R.Instance.onunload(); }
});
import { RemoteBridge, token_hash } from "../src/bridge";
import { content_digest } from "../src/sync/types";

const Databases = new WeakMap<Map<string, string>, IDBFactory>();

async function wait_for_edit(Instance: any): Promise<void>
{
	for(let Index = 0; Index < 400 && !Instance.Edits.Store.Data.Writes.length; Index++) { await new Promise(Resolve => setTimeout(Resolve, 5)); }
}

async function mobile_fixture(Http?: (Params: any) => Promise<any>, Saved?: { Files?: Map<string, string>; Local?: Map<string, string>; Secrets?: Map<string, string>; Clone?: typeof structuredClone; Fetch?: typeof fetch; Vault?: string }, Desktop?: { spawn(Cli: string, Args: string[], Options: any): unknown })
{
	const Required: string[] = []; const Files = Saved?.Files ?? new Map<string, string>(); const Local = Saved?.Local ?? new Map<string, string>();
	if(!Databases.has(Local)) { Databases.set(Local, new IDBFactory()); }
	const WorkspaceEvents = new Map<string, ((...Args: any[]) => void)[]>(), Views = new Map<string, (Leaf: any) => any>();
	const Tabs: any[] = [], Settings: any[] = [], Notices: string[] = [], Modals: any[] = [];
	class Component { constructor(..._Args: any[]) { } }
	class TestModal extends Component
	{
		Buttons: any[] = []; onClose = () => {};
		contentEl = { empty() {}, createEl: (_Tag: string, Options: any) => { const Node = { ...Options, addEventListener: (_Event: string, Handler: () => void) => { Node.click = Handler; }, click: () => {} }; this.Buttons.push(Node); return Node; } };
		constructor(...Args: any[]) { super(...Args); Modals.push(this); }
		open() {} close() { this.onClose(); }
	}
	class Setting
	{
		Name = ""; Desc = ""; Controls: any[] = [];
		nameEl = { id: "" }; descEl = { setAttribute() {} };
		constructor(_Root: any) { Settings.push(this); }
		setClass(_Value: string) { return this; }
		setName(Value: string) { this.Name = Value; return this; }
		setDesc(Value: string) { this.Desc = Value; return this; }
		control(Type: string, Build: (Value: any) => void)
		{
			const Value: any = {
				Type, inputEl: { style: {}, setAttribute() {}, addClass() {}, addEventListener(_Name: string, Handler: any) { this.Input = Handler; } } as any,
				selectEl: { setAttribute() {}, replaceChildren: () => { Value.Options = {}; } },
				Options: {}, setValue(Value: unknown) { this.Value = Value; return this; }, setDisabled(Value: boolean) { this.Disabled = Value; return this; },
				setPlaceholder() { return this; }, setButtonText(Text: string) { this.Text = Text; return this; }, setCta() { return this; },
				addOption(Key: string, Label: string) { this.Options[Key] = Label; return this; },
				onChange(Handler: any) { this.Change = (Next: unknown) => { this.Value = Next; return Handler(Next); }; return this; },
				onClick(Handler: any) { this.Click = Handler; return this; }
			};
			this.Controls.push(Value); Build(Value); return this;
		}
		addToggle(Build: (Value: any) => void) { return this.control("toggle", Build); }
		addDropdown(Build: (Value: any) => void) { return this.control("dropdown", Build); }
		addText(Build: (Value: any) => void) { return this.control("text", Build); }
		addTextArea(Build: (Value: any) => void) { return this.control("textarea", Build); }
		addButton(Build: (Value: any) => void) { return this.control("button", Build); }
	}
	class SettingTab extends Component { containerEl = { empty: () => { Settings.length = 0; }, createEl: () => ({}) }; }
	class Notice { constructor(Text: string) { Notices.push(Text); } }
	class FileSystemAdapter { getBasePath() { return "/vault"; } }
	class Plugin
	{
		manifest = { id: "codex-sidebar", dir: ".obsidian/plugins/codex-sidebar" };
		app = {
			...(Saved?.Secrets ? { secretStorage: { getSecret: (Name: string) => Saved.Secrets!.get(Name) ?? null } } : {}),
			vault: {
				on: () => {},
				getName: () => Saved?.Vault ?? "test", adapter: Object.assign(new FileSystemAdapter(), {
					exists: async (Path: string) => Files.has(Path), read: async (Path: string) => Files.get(Path), write: async (Path: string, Text: string) =>
					{
						Files.set(Path, Text);
					}
				})
			},
			workspace: {
				activeLeaf: null as any,
				on: (Name: string, Handler: (...Args: any[]) => void) => { WorkspaceEvents.set(Name, [...WorkspaceEvents.get(Name) ?? [], Handler]); },
				onLayoutReady: () =>
				{
				}, getLeavesOfType: () => [], getActiveFile: () => null
			}
		};
		addStatusBarItem()
		{
			return {
				setText()
				{
				}
			};
		}
		registerEditorExtension()
		{
		} registerView(Name: string, Factory: (Leaf: any) => any)
		{
			Views.set(Name, Factory);
		} addCommand()
		{
		} addSettingTab(Tab: any)
		{
			Tabs.push(Tab);
		} registerMarkdownPostProcessor()
		{
		} registerEvent()
		{
		}
		registerDomEvent()
		{
		}
		addRibbonIcon()
		{
			return {
				addClass()
				{
				}, toggleClass()
				{
				}
			};
		}
		loadData()
		{
			throw new Error("desktop data must stay isolated");
		}
	}
	const Export = { exports: {} as any };
	const Define = () => ({});
	let BrowserRequests = 0;
	runInNewContext(readFileSync(process.env.CODEX_SIDEBAR_TEST_BUNDLE ?? "main.js", "utf8"), {
		module: Export, exports: Export.exports, crypto: { subtle: webcrypto.subtle, randomUUID }, indexedDB: Databases.get(Local), DOMException, structuredClone: Saved?.Clone ?? structuredClone, URL, Error, AbortController, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval, clearInterval,
		...(Desktop ? { process: { execPath: "C:/fixture/Obsidian.exe", env: { OPENAI_API_KEY: "inherited-fixture", CODEX_ACCESS_TOKEN: "inherited-fixture", SystemRoot: "C:/Windows" } } } : {}),
		fetch: Saved?.Fetch ?? (async (Url: string, Params: any) =>
		{
			BrowserRequests++;
			const Response = await Http?.({ ...Params, url: Url });
			return { status: Response.status, json: async () => Response.json };
		}),
		localStorage: { getItem: (Key: string) => Local.get(Key), setItem: (Key: string, Value: string) => Local.set(Key, Value), removeItem: (Key: string) => Local.delete(Key) },
		require(Name: string)
		{
			Required.push(Name);
			if(Name === "obsidian")
			{
				return { Plugin, ItemView: Component, PluginSettingTab: SettingTab, Setting, Modal: TestModal, MarkdownView: Component, Notice, FileSystemAdapter, Platform: { isMobileApp: !Desktop, isWin: !!Desktop }, requestUrl: Http };
			}
			if(Name === "@codemirror/state")
			{
				return { StateEffect: { define: Define }, StateField: { define: Define }, Prec: { highest: Define } };
			}
			if(Name === "@codemirror/view")
			{
				return { WidgetType: Component, keymap: { of: Define }, ViewPlugin: { fromClass: Define } };
			}
			if(Desktop)
			{
				if(Name === "node:path") { return PathApi; }
				if(Name === "node:string_decoder") { return DecoderApi; }
				if(Name === "node:fs") { return { existsSync: () => true, readFileSync: () => "---\nversion: 0.3.0\n---" }; }
				if(Name === "node:child_process") { return { spawn: Desktop.spawn, execFile: (_Cli: string, _Args: string[], _Options: unknown, Callback: Function) => Callback(null, "C:/fixture/codex.exe") }; }
			}
			throw new Error("mobile loaded forbidden module: " + Name);
		}
	});
	const Instance = new Export.exports.default(); await Instance.onload();
	// This fixture implements native JSON transport, not SSE or function-call responses.
	const Activate=Instance.start_backend.bind(Instance);
	Instance.start_backend=(Profile:any,Key:string,Catalog?:any[],SecretLink?:string)=>Activate(Profile.Kind==="api"?{...Profile,Stream:"buffered",HistoryTools:false}:Profile,Key,Catalog,SecretLink);
	return { Instance, activate_backend: Activate, Files, Required, Local, Tabs, Settings, Notices, Modals, MarkdownView: Component, Views, emit: (Name: string, ...Args: any[]) => WorkspaceEvents.get(Name)?.forEach(Handler => Handler(...Args)), browser_requests: () => BrowserRequests };
}

function bootstrap_http(Before?: (Params: any) => Promise<void>)
{
	let Threads = 0, Turns = 0;
	return async (Params: any) =>
	{
		await Before?.(Params);
		const Path = new URL(Params.url).pathname;
		const Body = Params.body ? JSON.parse(Params.body) : null;
		let Value: any = {};
		if(Path === "/info")
		{
			Value = { server: "test", vault: "test", cwd: "/vault", cli: "mock", pdfPageImages: 1 };
		}
		else if(Path === "/state")
		{
			Value = { state: null, cursor: 0 };
		}
		else if(Path === "/events")
		{
			Value = { events: [], cursor: 0 };
		}
		else if(Body?.method === "account/read")
		{
			Value = { account: { type: "chatgpt" } };
		}
		else if(Body?.method === "model/list")
		{
			Value = { data: [{ model: "test-model", displayName: "Test", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low" }] }], nextCursor: null };
		}
		else if(Body?.method === "skills/list")
		{
			Value = { data: [{ cwd: "/vault", skills: [{ name: "math-writing", path: "/skills/SKILL.md", enabled: true }] }] };
		}
		else if(Body?.method === "thread/start")
		{
			Threads++; Value = { model: "test-model", reasoningEffort: "low", thread: { id: "fixture-thread" + (Threads > 1 ? "-" + Threads : ""), ephemeral: true, path: null, turns: [] } };
		}
		else if(Body?.method === "turn/start")
		{
			Turns++; Value = { turn: { id: "fixture-turn" + (Turns > 1 ? "-" + Turns : "") } };
		}
		return { status: 200, json: Value };
	};
}

function deferred<T = void>()
{
	let Resolve!: (Value: T | PromiseLike<T>) => void;
	const PromiseValue = new Promise<T>(R => { Resolve = R; }); return { Promise: PromiseValue, resolve: Resolve };
}
async function wait_until(Check: () => boolean, Description: string): Promise<void>
{
	for(let I = 0; I < 300 && !Check(); I++) { await new Promise(R => setTimeout(R, 5)); }
	assert.ok(Check(), Description);
}

test("Windows settings start hidden Codex, switch API auth for chat and completion, and return to the existing login", async () =>
{
	const Key = "sk-synthetic-desktop-credential";
	const Processes: { Args: string[]; Calls: any[]; Killed: boolean }[] = [];
	const F = await mobile_fixture(undefined, undefined, { spawn(Cli, Args, Options)
	{
		assert.equal(Cli, "C:/fixture/codex.exe");
		assert.equal(Options.windowsHide, true);
		assert.equal(Options.shell, false);
		const Api = Args.includes('cli_auth_credentials_store="ephemeral"');
		if(Api) { assert.deepEqual({ ...Options.env }, { SystemRoot: "C:/Windows" }); }
		assert.ok(!Args.some(Arg => Arg.includes(Key)));
		const P = { Args, Calls: [] as any[], Killed: false }; Processes.push(P);
		const Stdout = new EventEmitter();
		const Stdin = Object.assign(new EventEmitter(), { end() {}, write(Text: string)
		{
			const Call = JSON.parse(Text); P.Calls.push(Call);
			let Result: any = {};
			if(Call.method === "config/read") { Result = { config: { cli_auth_credentials_store: "ephemeral", model_provider: "openai", openai_base_url: ApiKeyEndpoint } }; }
			if(Call.method === "configRequirements/read") { Result = { requirements: null }; }
			if(Call.method === "account/login/start") { assert.equal(Call.params.apiKey, Key); Result = { type: "apiKey" }; }
			if(Call.method === "account/read") { Result = { account: { type: Api ? "apiKey" : "chatgpt" } }; }
			if(Call.method === "model/list") { Result = { data: [{ model: "fixture", displayName: "Fixture", isDefault: true, defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low" }] }], nextCursor: null }; }
			if(Call.method === "skills/list") { Result = { data: [{ cwd: "/vault", skills: [{ name: "math-writing", path: "/skills/SKILL.md", enabled: true }] }] }; }
			if(Call.method === "thread/start") { Result = { thread: { id: "completion", ephemeral: true, path: null } }; }
			const Emit = (Value: unknown) => Stdout.emit("data", Buffer.from(JSON.stringify(Value) + "\n"));
			if(Call.id) { queueMicrotask(() => Emit({ id: Call.id, result: Result })); }
			if(Call.method === "turn/start") { queueMicrotask(() =>
			{
				Emit({ method: "item/completed", params: { threadId: "completion", item: { type: "agentMessage", id: "answer", text: '{"completion":"continued"}' } } });
				Emit({ method: "turn/completed", params: { threadId: "completion", turn: { status: "completed" } } });
			}); }
			return true;
		} });
		return Object.assign(new EventEmitter(), { stdout: Stdout, stdin: Stdin, stderr: new EventEmitter(), kill() { P.Killed = true; } });
	} });
	const P = F.Instance;
	try
	{
		F.Tabs[0].display();
		assert.deepEqual(Object.keys(F.Settings.find(S => S.Name === "Windows 本机 Agent").Controls[0].Options), ["claude", "antigravity", "dsh"]);
		const Local = F.Settings.find(S => S.Name === "本机 Codex").Controls[0];
		assert.equal(Local.Text, "启动本机 Codex");
		await Local.Click();
		assert.match(P.Status, /ChatGPT 登录/);
		assert.deepEqual(Processes[0].Calls.map(C => C.method), ["initialize", "initialized", "account/read", "model/list", "skills/list"]);
		const Session = P.Session.Id;
		const [Input, Connect] = F.Settings.find(S => S.Name === "OpenAI API Key").Controls;
		assert.equal(Input.inputEl.type, "password");
		Input.inputEl.value = Key;
		await Connect.Click();
		assert.equal(Input.inputEl.value, "");
		assert.match(P.Status, /API Key/);
		assert.equal(Processes[0].Killed, true);
		assert.equal(Processes[1].Calls.filter(C => C.method === "account/login/start").length, 1);
		await assert.rejects(P.start_local_codex("invalid-key"), /有效格式/);
		assert.equal(Processes[1].Killed, false);
		assert.equal(await P.request_completion({ Path: "scratch.md", Before: "", After: "" }, new AbortController().signal), "continued");
		assert.equal(Processes[2].Calls.find(C => C.method === "turn/start").params.input[1].name, "math-writing");
		assert.equal(Processes[2].Calls.filter(C => C.method === "account/login/start").length, 1);
		await Local.Click();
		assert.match(P.Status, /ChatGPT 登录/);
		assert.equal(P.Session.Id, Session);
		assert.ok([...F.Files.values(), ...F.Local.values(), ...F.Notices].every(Value => !Value.includes(Key)));
	}
	finally { P.onunload(); }
});

test("mobile settings use the paired bridge's API mode and never send an API login request", async () =>
{
	const Calls: string[] = [];
	const Base = bootstrap_http();
	const F = await mobile_fixture(async Params =>
	{
		const Method = Params.body ? JSON.parse(Params.body).method : "";
		if(Method) { Calls.push(Method); }
		return Method === "account/read" ? { status: 200, json: { account: { type: "apiKey" } } } : Base(Params);
	});
	try
	{
		F.Tabs[0].display();
		assert.ok(!F.Settings.some(S => S.Name === "本机 Codex" || S.Name === "OpenAI API Key"));
		F.Settings.find(S => S.Name === "远程服务地址").Controls[0].Change("https://bridge.example");
		F.Settings.find(S => S.Name === "配对密钥").Controls[0].Change("fixture-pairing-token");
		await F.Settings.find(S => S.Name === "连接电脑上的独立 Codex").Controls[0].Click();
		assert.match(F.Settings.find(S => S.Name === "连接电脑上的独立 Codex").Desc, /已连接 \(API Key\)/);
		assert.ok(Calls.includes("account/read") && Calls.includes("thread/start"));
		assert.ok(!Calls.some(Method => Method.startsWith("account/login")));
		assert.ok(F.Required.every(Name => !Name.startsWith("node:")));
	}
	finally { F.Instance.onunload(); }
});

test("mobile API mode saves a confirmed-write proposal locally, isolates providers, and restores without a saved key", async () =>
{
	const Key = "fixture-mobile-key-secret", Requests: any[] = [];
	const Old = "证明: $1+1=3$.", New = "证明: $1+1=2$.", Before = "unrelated note text\n\n" + Old;
	let F: Awaited<ReturnType<typeof mobile_fixture>>;
	const Http = async (Params: any) =>
	{
		assert.equal(Params.headers.Authorization, "Bearer " + Key);
		if(Params.method === "GET")
		{
			assert.equal(Params.url, "https://api.deepseek.com/models");
			assert.equal(Params.body, undefined);
			return { status: 200, json: { data: [{ id: "deepseek-v4-pro", effort: { supported_levels: ["high", "max"] } }] } };
		}
		assert.equal(Params.url, "https://api.deepseek.com/chat/completions");
		const Body = JSON.parse(Params.body); Requests.push(Body);
		assert.equal(Body.model, "deepseek-v4-pro");
		assert.equal(Body.reasoning_effort, "max"); assert.equal(Body.thinking.type, "enabled");
		assert.ok(Body.messages.at(-1).content.includes(Old)); assert.ok(!Params.body.includes("unrelated note text"));
		assert.ok(!Params.body.includes(Key)); assert.equal(Body.tools, undefined);
		const State = [...F.Files.entries()].find(([Path]) => /backend-.*-state-v2\.json$/.test(Path))?.[1];
		assert.ok(State); assert.equal(JSON.parse(State).Sync.Operations[0].Status, "running");
		return { status: 200, json: { choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, kind: "note-edit", status: "proposal", markdown: New, rationale: "仅纠正计算." }) } }] } };
	};
	F = await mobile_fixture(Http);
	const P = F.Instance, Remote = P.Session.Id;
	let Current = Before, Writes = 0;
	P.Edits.Host.read_current = async () => Current;
	P.Edits.Host.compare_write = async (_: string, Expected: string, Next: string) => { assert.equal(Current, Expected); Current = Next; Writes++; };
	const From = Before.indexOf(Old);
	const Source = { Path: "scratch.md", Mode: "编辑", Kind: "选区", Text: Old, SelectedText: Old, Selection: { From, To: From + Old.length }, Mapping: "源文本", Heading: "", LineStart: 2, LineEnd: 2, Truncated: false, CapturedAt: "original-time", Version: await version_of(Before) };
	let Id = "";
	try
	{
		F.Tabs[0].display();
		F.Settings.find(S => S.Name === "API 直连").Controls[0].Change("deepseek");
		const [Input] = F.Settings.find(S => S.Name === "直连 API Key").Controls;
		Input.inputEl.value = Key;
		const [Picker, Load] = F.Settings.find(S => S.Name === "上游模型").Controls;
		await Load.Click(); assert.equal(Picker.Options["deepseek-v4-pro"], "deepseek-v4-pro");
		assert.equal(Picker.Value, "");
		Picker.Change("deepseek-v4-pro");
		assert.equal(F.Settings.find(S => S.Name === "API 模型 ID").Controls[0].Value, "deepseek-v4-pro");
		const Button = F.Settings.flatMap(S => S.Controls).find(Control => Control.Text === "启用 API 直连");
		await Button.Click();
		assert.equal(Input.inputEl.value, ""); assert.equal(P.Remote.Enabled, false); assert.equal(P.State.Settings.Completion, false);
		assert.equal(F.Settings.find(S => S.Name === "上游模型").Controls[0].Value, "deepseek-v4-pro");
		assert.equal(F.Settings.find(S => S.Name === "API 模型 ID").Controls[0].Value, "deepseek-v4-pro");
		Id = P.Session.Id; assert.notEqual(Id, Remote); assert.equal(Requests.length, 0);
		assert.deepEqual(Array.from(P.Models[0].supportedReasoningEfforts, (X: any) => X.reasoningEffort), ["none", "high", "max"]);
		await P.update_run_settings("deepseek-v4-pro", "max", false);
		assert.equal(await P.send_chat("修正这段", Source, null, { Mode: "edit", Scope: "captured" }), true);
		await wait_for_edit(P);
		assert.equal(Requests.length, 1); assert.equal(Writes, 0); assert.equal(P.Session.Messages.at(-1).CompletionStatus, "completed");
		await P.Edits.confirm(P.Edits.Store.Data.Writes[0].Id);
		assert.equal(Writes, 1); assert.equal(Current, Before.replace(Old, New));
		await P.start_backend({ Kind: "api", Provider: "google", Model: "fixture" }, "another-fixture-key");
		assert.notEqual(P.Session.Id, Id); assert.equal(P.Session.Messages.length, 0); assert.equal(Requests.length, 1);
		await P.set_remote_mode(true); assert.equal(P.Session.Id, Remote);
		await P.start_backend({ Kind: "api", Provider: "deepseek", Model: "deepseek-v4-pro" }, Key);
		assert.equal(P.Session.Id, Id); assert.equal(P.Session.Messages.length, 2);
		assert.equal(P.State.Settings.Effort, "max");
		assert.ok(F.Required.every(Name => !Name.startsWith("node:")));
		assert.ok([...F.Local.values(), ...F.Files.values(), ...F.Notices].every(Value => !Value.includes(Key)));
	}
	finally { P.onunload(); }
	const Restart = await mobile_fixture(Http, { Files: F.Files, Local: F.Local });
	try
	{
		assert.equal(Restart.Instance.Session.Id, Id); assert.equal(Restart.Instance.Session.Messages.length, 2);
		await assert.rejects(Restart.Instance.ensure_connection(), /API Key/); assert.equal(Requests.length, 1);
	}
	finally { Restart.Instance.onunload(); }
});

test("mobile reopens a remembered Go buffered connection without storing the key in plugin state or resubmitting", async () =>
{
	const Key = "fixture-only-go-secret", Alias = "fixture-go", Model = "deepseek-v4.1-flash";
	const Profile = { Kind: "api", Provider: "opencode", Model, Stream: "buffered", HistoryTools: false };
	const Secrets = new Map([[Alias, Key]]), Catalog = [{ Id: Model, Protocol: "chat" }];
	let Posts = 0;
	const Http = async (Params: any) =>
	{
		if(Params.method === "GET") { assert.equal(Params.headers.Authorization, undefined); return { status: 200, json: { data: [{ id: Model, api: { "chat-completions": {} } }] } }; }
		Posts++;
		assert.equal(Params.headers.Authorization, `Bearer ${Key}`);
		assert.equal(JSON.parse(Params.body).stream, false);
		return { status: 200, json: { id: "receipt-" + Posts, model: Model, choices: [{ message: { content: "OK" }, finish_reason: "stop" }] } };
	};
	const F = await mobile_fixture(Http, { Secrets }), P = F.Instance;
	try
	{
		await F.activate_backend(Profile, "", Catalog, Alias);
		assert.equal(P.ApiSecrets.alias(P.Backend), Alias);
		await assert.rejects(F.activate_backend({ ...Profile, Identity: "other-account" }, "", Catalog), /API Key/);
		await assert.rejects(F.activate_backend({ ...Profile, Provider: "compatible", Base: "https://other.invalid/v1" }, "", Catalog), /API Key/);
		assert.equal(Posts, 0);
	}
	finally { P.onunload(); await P.SaveQueue?.catch(() => {}); }
	const Reopen = () => mobile_fixture(Http, { Files: F.Files, Local: F.Local, Secrets });
	const R = await Reopen(), Q = R.Instance;
	try
	{
		assert.equal(Q.Backend.Stream, "buffered");
		await Q.ensure_connection();
		assert.equal(Posts, 0);
		assert.equal(await Q.send_message("只回复 OK", null), true);
		for(let I = 0; I < 200 && (Q.Busy || Q.BackendSaveBlocked); I++) { await new Promise(R => setTimeout(R, 5)); }
		assert.equal(Q.Session.Messages.at(-1).Text, "OK");
		assert.equal(Q.Session.Messages.at(-1).BackendResult.Metadata.Transport, "buffered");
		assert.equal(Posts, 1);
		assert.ok([...F.Local.values(), ...F.Files.values(), ...R.Notices].every(Value => !Value.includes(Key)));
		Q.ApiSecrets.set(Q.Backend, null);
		assert.equal(Secrets.get(Alias), Key, "unlinking must not delete another plugin's secret");
	}
	finally { Q.onunload(); await Q.SaveQueue?.catch(() => {}); }
	const Unlinked = await Reopen();
	try { await assert.rejects(Unlinked.Instance.ensure_connection(), /API Key/); assert.equal(Posts, 1); }
	finally { Unlinked.Instance.onunload(); }
});

test("failed API activation keeps the draft and the selected catalog model for an in-place retry", async () =>
{
	const Key = "fixture-valid-format", Model = "go-fixture-model";
	let DirectoryRequests = 0;
	const F = await mobile_fixture(async Params =>
	{
		assert.equal(Params.method, "GET");
		assert.equal(Params.url, "https://opencode.ai/inference/go/v1/models");
		DirectoryRequests++;
		return { status: 200, json: { data: [{ id: Model }] } };
	});
	const P = F.Instance, Original = P.State.ActiveId, Tab = F.Tabs[0];
	const Row = (Name: string) => F.Settings.find(S => S.Name === Name);
	const Setup = () => F.Settings.find(S => S.Controls.some((Control: { Text?: string }) => Control.Text === "启用 API 直连"));
	const Activate = () => Setup().Controls[0].Click();
	try
	{
		Tab.display();
		Row("API 直连").Controls[0].Change("opencode");
		const [Picker, Load] = Row("上游模型").Controls, [Input] = Row("直连 API Key").Controls;
		await Load.Click(); Picker.Change(Model);
		await Activate(); // Missing key; no backend change.
		assert.match(Setup().Desc, /启用失败.*API Key/);
		assert.equal(Row("API 模型 ID").Controls[0].Value, Model);
		assert.equal(Row("上游模型").Controls[0].Value, Model);
		assert.equal(P.State.ActiveId, Original);
		Input.inputEl.value = Key;
		P.ChatPreparing = true;
		await Activate(); // Busy state must not destroy the filled form either.
		P.ChatPreparing = false;
		assert.match(Setup().Desc, /启用失败.*等待当前操作/);
		assert.equal(Input.inputEl.value, Key);
		assert.equal(Row("API 模型 ID").Controls[0].Value, Model);
		assert.equal(Row("上游模型").Controls[0].Value, Model);
		await Activate();
		assert.equal(P.Backend.Provider, "opencode");
		assert.equal(P.Backend.Model, Model);
		assert.match(Setup().Desc, /已启用 OpenCode Go.*验证权限/);
		assert.equal(Row("当前连接").Desc, "OpenCode Go · " + Model);
		assert.equal(DirectoryRequests, 1);
		assert.equal(Input.inputEl.value, "");
		assert.ok([...F.Local.values(), ...F.Files.values(), ...F.Notices].every(Value => !Value.includes(Key)));
		Input.inputEl.value = Key;
		Tab.hide();
		assert.equal(Input.inputEl.value, "");
	}
	finally { P.onunload(); }
});

test("model picker drops late catalogs on provider or key changes and still accepts a manual ID if discovery fails", async () =>
{
	let CompleteGo!: (Result: any) => void, CompleteCustom!: (Result: any) => void;
	const F = await mobile_fixture(async Params =>
	{
		assert.equal(Params.method, "GET");
		if(Params.url === "https://opencode.ai/inference/go/v1/models")
		{
			assert.equal(Params.headers.Authorization, undefined);
			return new Promise(Resolve => { CompleteGo = Resolve; });
		}
		assert.equal(Params.url, "https://proxy.example/v1/models");
		return new Promise(Resolve => { CompleteCustom = Resolve; });
	});
	const Row = (Name: string) => F.Settings.find(S => S.Name === Name);
	try
	{
		F.Tabs[0].display();
		const [Provider] = Row("API 直连").Controls, [Key] = Row("直连 API Key").Controls;
		const Catalog = Row("上游模型"), [Picker, Load] = Catalog.Controls;
		Provider.Change("opencode");
		const Go = Load.Click();
		assert.equal(Load.Disabled, true);
		Provider.Change("compatible");
		assert.equal(Load.Disabled, false);
		Row("自定义 HTTPS 基础地址").Controls[0].Change("https://proxy.example/v1");
		Key.inputEl.value = "fixture-catalog-key"; Key.inputEl.Input();
		const Custom = Load.Click();
		CompleteGo({ status: 200, json: { data: [{ id: "wrong-provider" }] } });
		await Go;
		assert.equal(Picker.Options["wrong-provider"], undefined);
		assert.equal(Load.Disabled, true);
		CompleteCustom({ status: 404, json: {} });
		await Custom;
		assert.match(Catalog.Desc, /HTTP 404.*手动/);
		assert.equal(Picker.Disabled, true);
		Row("API 模型 ID").Controls[0].Change("manual-model");
		const Obsolete = Load.Click();
		Key.inputEl.value = "different-fixture-key"; Key.inputEl.Input();
		CompleteCustom({ status: 200, json: { data: [{ id: "wrong-key" }] } });
		await Obsolete;
		assert.equal(Picker.Options["wrong-key"], undefined);
		await F.Settings.flatMap(S => S.Controls).find(Control => Control.Text === "启用 API 直连").Click();
		assert.equal(F.Instance.Backend.Model, "manual-model");
		assert.ok([...F.Local.values(), ...F.Files.values(), ...F.Notices].every(Value => !Value.includes("different-fixture-key")));
	}
	finally { F.Instance.onunload(); }
});

test("an API transport failure retains an unknown result and allows switching without retrying", async () =>
{
	let Requests = 0, CatalogReads=0;
	const F = await mobile_fixture(async (Params:any) => { if(Params.method==="GET"){CatalogReads++;}else{Requests++;} throw Error("connection lost"); }), P = F.Instance;
	try
	{
		await P.start_backend({ Kind: "api", Provider: "openai", Model: "fixture" }, "fixture-transport-key");
		assert.equal(Requests,0,"model catalog GET is not inference");assert.equal(CatalogReads,1);
		assert.equal(await P.send_message("original", null), true);
		// Busy=false precedes the durable unknown-result observation on this path.
		for(let I = 0; I < 200 && (P.Busy || P.State.Sync.Operations[0]?.Status !== "submission-unknown"); I++) { await new Promise(Resolve => setTimeout(Resolve, 5)); }
		assert.equal(P.State.Sync.Operations[0].Status, "submission-unknown"); assert.equal(P.Busy, false);
		assert.match(P.Status, /待核对/); assert.equal(P.Session.Messages.length, 1); assert.equal(Requests, 1);
		await P.set_remote_mode(true);
		assert.equal(P.Remote.Enabled, true); assert.equal(Requests, 1);
		const Saved = [...F.Files.entries()].find(([Path]) => /backend-.*-state-v2\.json$/.test(Path))?.[1];
		assert.equal(JSON.parse(Saved!).Sync.Operations[0].Status, "submission-unknown");
	}
	finally { P.onunload(); }
});

test("Go effort flows from the catalog through sidebar settings and the saved run to the actual request", async () =>
{
	const Model = "glm-5.3-flash", Key = "fixture-go-effort-key", Requests: any[] = [];
	let Available = ["low", "high", "max"], Reads = 0;
	const F = await mobile_fixture(async Params =>
	{
		if(Params.method === "GET")
		{
			assert.equal(Params.url, "https://opencode.ai/inference/go/v1/models"); assert.equal(Params.headers.Authorization, undefined);
			Reads++;
			return { status: 200, json: { data: [{ id: Model, api: { "chat-completions": {} }, capabilities: { reasoning: { supported: true, effort: Available } } }] } };
		}
		assert.equal(Params.url, "https://opencode.ai/inference/go/openai/v1/chat/completions"); assert.equal(Params.headers.Authorization, "Bearer " + Key);
		Requests.push(JSON.parse(Params.body));
		return { status: 200, json: { choices: [{ finish_reason: "stop", message: { content: "fixture response" } }] } };
	});
	const P = F.Instance, Tab = F.Tabs[0];
	const Finish = async () =>
	{
		for(let I = 0; I < 40 && P.Busy; I++) { await new Promise(Resolve => setTimeout(Resolve, 5)); }
		assert.equal(P.Busy, false);
	};
	try
	{
		Tab.display();
		F.Settings.find(S => S.Name === "API 直连").Controls[0].Change("opencode");
		const [Picker, Load] = F.Settings.find(S => S.Name === "上游模型").Controls;
		await Load.Click(); Picker.Change(Model);
		F.Settings.find(S => S.Name === "直连 API Key").Controls[0].inputEl.value = Key;
		await F.Settings.flatMap(S => S.Controls).find(C => C.Text === "启用 API 直连").Click();
		assert.equal(Reads, 1, "activation reuses the catalog fetched in settings");
		assert.deepEqual(Array.from(P.Models[0].supportedReasoningEfforts, (X: any) => X.reasoningEffort), ["low", "high", "max"]);
		assert.equal(P.State.Settings.Effort, "");
		await P.update_run_settings(Model, "max", true);
		assert.equal(P.State.Settings.Effort, "max"); assert.equal(P.State.Settings.Fast, false);
		assert.equal(await P.send_message("original exercise", null), true); await Finish();
		assert.equal(Requests[0].reasoning_effort, "max"); assert.equal(P.State.Sync.Operations.at(-1).Input.Run.Effort, "max");
		await P.start_backend({ Kind: "api", Provider: "opencode", Model }, Key);
		assert.equal(P.State.Settings.Effort, "max");
		Available = ["low", "high"];
		await P.reconnect();
		assert.equal(P.State.Settings.Effort, "max", "an unavailable saved value is not silently replaced");
		assert.equal(await P.send_message("unavailable effort", null), false);
		assert.equal(Requests.length, 1);
		assert.match(P.Status, /无法确认.*思考档次/);
		await P.update_run_settings(Model, "", false);
		assert.equal(await P.send_message("use provider default", null), true); await Finish();
		assert.equal(Requests.length, 2); assert.equal(Requests[1].reasoning_effort, undefined);
	}
	finally { P.onunload(); }
});

test("Gemini model-specific effort survives reactivation and enters the durable chat request", async () =>
{
	const Key = "fixture-gemini-effort-key", Model = "gemini-3.1-flash-lite", Bodies: any[] = [];
	const F = await mobile_fixture(async Params =>
	{
		assert.equal(Params.method, "POST"); assert.equal(Params.url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions");
		assert.equal(Params.headers.Authorization, "Bearer " + Key);
		Bodies.push(JSON.parse(Params.body));
		return { status: 200, json: { choices: [{ finish_reason: "stop", message: { content: "fixture answer" } }] } };
	});
	const P = F.Instance;
	try
	{
		await P.start_backend({ Kind: "api", Provider: "google", Model }, Key);
		assert.deepEqual(Array.from(P.Models[0].supportedReasoningEfforts, (X: any) => X.reasoningEffort), ["minimal", "low", "medium", "high"]);
		await P.update_run_settings(Model, "minimal", false);
		await P.start_backend({ Kind: "api", Provider: "google", Model }, Key);
		assert.equal(P.State.Settings.Effort, "minimal");
		assert.equal(await P.send_message("verify the selected level", null), true);
		for(let I = 0; I < 40 && P.Busy; I++) { await new Promise(Resolve => setTimeout(Resolve, 5)); }
		assert.equal(Bodies.length, 1); assert.equal(P.Busy, false);
		assert.equal(Bodies[0].extra_body.google.thinking_config.thinking_level, "minimal");
		assert.equal(Bodies[0].reasoning_effort, undefined);
		assert.equal(P.State.Sync.Operations.at(-1).Input.Run.Effort, "minimal");
		await P.start_backend({ Kind: "api", Provider: "google", Model: "gemini-flash-latest" }, Key);
		assert.equal(P.State.Settings.Effort, ""); assert.equal(P.Models[0].supportedReasoningEfforts.length, 0);
	}
	finally { P.onunload(); }
});

function source_view(Fixture: Awaited<ReturnType<typeof mobile_fixture>>, Path: string, Text: string)
{
	const View = new Fixture.MarkdownView() as any;
	Object.assign(View, { file: { path: Path }, containerEl: { isConnected: true }, getViewType: () => "markdown", getMode: () => "source", getViewData: () => Text, editor: { getSelection: () => "", getCursor: () => ({ line: 0, ch: 0 }), posToOffset: (Pos: { line: number; ch: number }) => Text.split("\n").slice(0, Pos.line).reduce((N, L) => N + L.length + 1, 0) + Pos.ch, lineCount: () => Text.split("\n").length } });
	const Workspace = Fixture.Instance.app.workspace;
	Workspace.activeLeaf = { view: View }; Workspace.getActiveViewOfType = () => Workspace.activeLeaf?.view.getViewType() === "markdown" ? Workspace.activeLeaf.view : null;
	Workspace.getActiveFile = () => Workspace.activeLeaf?.view.file ?? null;
	Fixture.Instance.app.vault.getFileByPath = (Value: string) => ({ path: Value }); Fixture.Instance.app.metadataCache = { getFileCache: () => ({ headings: [] }) };
	return View;
}

test("native note event handlers in the mobile-safe bundle switch locally without RPC, keep source/history/settings, and defer drafts and turns", async () =>
{
	const F = await mobile_fixture(), P = F.Instance;
	try
	{
		const Old = P.State.ActiveId; source_view(F, "A.md", "# A\n\n$x=1$."); F.emit("file-open");
		assert.equal(P.NoteSessions.Data.Enabled, true); assert.equal(P.NoteSessions.Path, "A.md");
		Object.assign(P.State.Settings, { Model: "saved-model", Effort: "xhigh", Fast: true }); const Settings = JSON.stringify(P.State.Settings);
		await P.NoteSessions.flush(); const A = P.State.ActiveId; assert.notEqual(A, Old); assert.ok(P.State.Sessions.some((Value: any) => Value.Id === Old)); assert.equal(P.Capture.Snapshot, null);
		const APosition = P.default_position();
		assert.equal(APosition.Path, "A.md"); assert.equal(APosition.Mapping, "仅位置");
		P.Session.Messages.push({ Id: "original", Role: "user", Text: "original question", Context: APosition });
		P.Busy = true; source_view(F, "B.md", "# B\n\n$x=2$."); F.emit("active-leaf-change"); F.emit("file-open"); await P.NoteSessions.flush();
		assert.equal(P.State.ActiveId, A); assert.equal(P.Session.Messages[0].Context.Path, "A.md"); assert.equal(P.Capture.Snapshot, null);
		P.Busy = false; await P.NoteSessions.flush(); const B = P.State.ActiveId; assert.notEqual(A, B); assert.equal(P.default_position().Path, "B.md");
		assert.equal(P.State.Sessions.find((Value: any) => Value.Id === A).Messages[0].Context.Path, "A.md");
		const Sidebar = F.Views.get("codex-sidebar-view")!({}); Sidebar.Input = { value: "中文草稿" };
		P.app.workspace.getLeavesOfType = (Type: string) => Type === "codex-sidebar-view" ? [{ view: Sidebar }] : [];
		source_view(F, "A.md", "# A\n\n$x=1$."); F.emit("file-open"); await P.NoteSessions.flush(); assert.equal(P.State.ActiveId, B);
		Sidebar.Input.value = ""; await P.NoteSessions.flush(); assert.equal(P.State.ActiveId, A);
		P.app.workspace.activeLeaf = { view: { getViewType: () => "codex-sidebar-view" } }; F.emit("active-leaf-change"); assert.equal(P.State.ActiveId, A);
		assert.equal(JSON.stringify(P.State.Settings), Settings); assert.equal(P.State.Sessions.length, 3); assert.equal(F.browser_requests(), 0); assert.equal(P.NoteSessions.Error, "");
		assert.equal(JSON.stringify(P.State).includes("codex-sidebar-note-sessions"), false);
		P.State.Settings.AutoCapture = false; source_view(F, "C.md", "# Private capture opt-out"); F.emit("file-open"); await P.NoteSessions.flush(); assert.equal(P.Capture.Snapshot, null); assert.equal(P.default_position(), null);
	}
	finally { P.onunload(); }
});

test("warm note switches expose the right source before disk I/O, queued revisits keep the last focus and full history", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Gate = deferred();
	const visit = (Name: string) => { source_view(F, Name + ".md", "# " + Name); F.emit("file-open"); return P.NoteSessions.flush(); };
	try
	{
		await visit("A"); const A = P.Session.Id;
		P.Session.Messages.push({ Id:"a", Role:"assistant", Text:"A 的原回答" });
		await visit("B"); const B = P.Session.Id;
		const Before = P.Writes.Stats.coalesced;
		const Block = P.Writes.enqueue(() => Gate.Promise);
		for(const [Name, Id] of [["A", A], ["B", B], ["A", A]])
		{
			const Done = visit(Name);
			await wait_until(() => P.Session.Id === Id && !P.NoteSessions.Switching, "warm note ready without releasing disk");
			await Done; assert.equal(P.default_position().Path, Name + ".md");
		}
		assert.equal(P.Writes.Stats.coalesced - Before, 2);
		assert.equal(JSON.parse(F.Files.get(P.RemoteStatePath)!).ActiveId, B);
		P.Session.Messages.push({ Id:"later", Role:"assistant", Text:"not part of the earlier checkpoint" });
		Gate.resolve(); await Block; await P.SaveQueue;
		const Durable = JSON.parse(F.Files.get(P.RemoteStatePath)!);
		assert.equal(Durable.ActiveId, A); assert.equal(Durable.Sessions.find((s:any)=>s.Id===A).Messages[0].Text, "A 的原回答");
		assert.equal(Durable.Sessions.find((s:any)=>s.Id===A).Messages.length,1);
		const NewGate=deferred(), Hold=P.Writes.enqueue(()=>NewGate.Promise);
		const Cold=visit("C");
		try {
			await wait_until(()=>P.Session.Id!==A,"first local session selected");
			assert.equal(P.NoteSessions.Switching,true);
		} finally { NewGate.resolve(); }
		await Hold; await Cold;
		assert.equal(JSON.parse(F.Files.get(P.RemoteStatePath)!).ActiveId,P.Session.Id);
		assert.equal(F.browser_requests(),0);
	}
	finally { Gate.resolve(); P.onunload(); }
});

for(const Fails of [false, true]) test("obsolete history load cannot select or block the new note: " + (Fails ? "failed" : "finished"), async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Enter = deferred(), Release = deferred();
	const visit = (Name:string) => { source_view(F,Name+".md","# "+Name); F.emit("file-open"); return P.NoteSessions.flush(); };
	try
	{
		await visit("A"); const A = P.Session.Id; await visit("B"); const B = P.Session.Id;
		await visit("C"); const seen:string[] = [], refresh = P.refresh.bind(P), load=P.ensure_session_history.bind(P);
		P.refresh=()=>{seen.push(P.Session.Id);refresh();};
		P.ensure_session_history=async(id:string)=>{if(id===A){Enter.resolve();await Release.Promise;if(Fails)throw Error("obsolete load failed");}return load(id);};
		const first=visit("A"); await Enter.Promise; void visit("B"); Release.resolve(); await first; await P.NoteSessions.flush();
		assert.equal(P.Session.Id,B);assert.ok(!seen.includes(A));assert.equal(P.default_position().Path,"B.md");
	}
	finally { Release.resolve(); P.onunload(); }
});

test("bridge restore retains locally linked note sessions and the intended active conversation and client edit scope without mixing local mappings into remote state", async () =>
{
	for(const ServerScope of [undefined, "ai"])
	{
	const Ordinary = bootstrap_http(), F = await mobile_fixture(async Params =>
	{
		if(new URL(Params.url).pathname === "/state" && Params.method === "GET") { return { status: 200, json: { state: { Settings: { Model: "test-model", Effort: "low", EditScope: ServerScope }, Sessions: [{ Id: "server-existing", Title: "Server", ThreadId: null, Messages: [] }], ActiveId: "server-existing" }, cursor: 0 } }; }
		return Ordinary(Params);
	});
	const P = F.Instance;
	try
	{
		source_view(F, "A.md", "# A"); F.emit("file-open"); await P.NoteSessions.flush(); const A = P.State.ActiveId;
		P.Session.Messages.push({ Id: "local-only", Role: "user", Text: "unsynced note history" });
		P.State.Settings.EditScope = "captured";
		P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture"; P.Remote.Transport = "native";
		await P.ensure_connection(); assert.equal(P.State.ActiveId, A); assert.equal(P.Session.Messages[0].Id, "local-only");
		assert.ok(P.State.Sessions.some((Value: any) => Value.Id === "server-existing")); assert.equal(P.NoteSessions.Data.Links[0].SessionId, A);
		assert.equal(JSON.stringify(P.State).includes('"Links"'), false);
		assert.equal(P.State.Settings.EditScope, "captured");
	}
	finally { P.onunload(); }
	}
});

test("a normal mobile question sends only the click-time location; replay ignores refocus and keeps the two-input skill contract", async () =>
{
	const Calls: any[] = [], Http = bootstrap_http();
	const F = await mobile_fixture(async Params => { if(Params.body) { Calls.push(JSON.parse(Params.body)); } return Http(Params); });
	const P = F.Instance, V = F.Views.get("codex-sidebar-view")!({});
	P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	try
	{
		const View = source_view(F, "Example.md", "# marker-heading\n\nmarker-body");
		let Reads = 0;
		View.getViewData = () => { Reads++; return "marker-body"; };
		F.emit("file-open"); await P.NoteSessions.flush();
		V.Input = { value: "为什么这里成立？" }; V.refresh_quote = () => {};
		V.sync_draft(); V.save_draft(true);
		View.editor.getCursor = () => ({ line: 2, ch: 1 });
		await V.send_input("question");
		const User = P.Session.Messages.find((M:any) => M.Role === "user");
		assert.equal(User.Context.LineStart, 2); assert.equal(User.Context.Mapping, "仅位置");
		assert.equal(User.Context.Text, ""); assert.equal(User.Sources.length, 0);
		assert.match(User.ContextLabel, /第 3 行 · 仅位置/);
		const Turns = () => Calls.filter(C => C.method === "turn/start").map(C => C.params.input);
		assert.equal(Turns().length, 1);
		const Input = Turns()[0]; assert.equal(Input.length, 2); assert.equal(Input[1].name, "math-writing");
		assert.match(Input[0].text, /"path":"Example.md"/); assert.match(Input[0].text, /"line_start":3/);
		assert.equal(Reads, 0); assert.doesNotMatch(JSON.stringify([Calls, P.State]), /marker-(body|heading)/);
		P.handle_message({ method:"turn/completed", params:{ threadId:"fixture-thread", turn:{ id:"fixture-turn", status:"completed" } } });
		P.Capture.LastView = source_view(F, "Other.md", "marker-other");
		assert.equal(await P.resend_message(User.Id), true);
		assert.equal(Turns()[1][0].text, Input[0].text);
		assert.deepEqual(P.Session.Messages.find((M:any) => M.Role === "user").Context, User.Context);
	}
	finally { P.onunload(); }
});

test("a PDF question uses only a physical page even when the cached file is an image; opt-out sends neither", async () =>
{
	for(const Enabled of [true, false])
	{
		const Requests: any[] = [], Http = bootstrap_http();
		const F = await mobile_fixture(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } return Http(Params); });
		const P = F.Instance, V = F.Views.get("codex-sidebar-view")!({});
		P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
		try
		{
			const Root = { isConnected:true, ownerDocument:{}, querySelectorAll:()=>[], querySelector:(S:string) => S.includes(".pdf-page-input") ? { value:"17" } : S.includes("input[type=number]") ? { value:"98" } : null, getBoundingClientRect:()=>({}) };
			P.Capture.LastView = { file:{ path:"scan.pdf",extension:"pdf" }, containerEl:Root, getViewType:()=>"pdf" };
			P.Capture.Snapshot = { Kind:"当前位置", Path:"scan.pdf", Text:"old-page", Pdf:{ Pages:[{ Number:3 }] } };
			P.State.Settings.AttachContext = Enabled;
			V.Input = { value:"如何理解？" }; V.refresh_quote = () => {};
			await V.send_input("question");
			const Input = Requests.find(R => R.method === "turn/start").params.input;
			assert.equal(Input.length, 2); assert.doesNotMatch(JSON.stringify(Input), /old-page|type":"image/);
			const User = P.Session.Messages.find((M:any) => M.Role === "user");
			if(Enabled) { assert.match(Input[0].text, /"pdf_page":17/); assert.equal(User.Context.ReadingPage, 17); }
			else { assert.equal(Input[0].text,"如何理解？"); assert.equal(User.Context, null); }
		}
		finally { P.onunload(); }
	}
});

test("question actions never infer a preview from request text, including the former write-intent trigger", async () =>
{
	for(const Text of ["写一个简短的17题证明上去, 只需包含思路", "请修正这段证明", "解答"])
	for(const Mode of [undefined, "question"])
	{
		const { Instance } = await mobile_fixture(bootstrap_http());
		Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
		try
		{
			assert.equal(await Instance.send_chat(Text, null, null, Mode ? { Mode } : {}), true);
			assert.equal(Instance.Session.Messages.find((Value: any) => Value.Role === "user").Task, undefined);
			assert.equal(Instance.Edits.Store.Data.Records.length, 0);
		}
		finally { Instance.onunload(); }
	}
});

for(const Mode of ["edit","question"]) test("a completed turn racing its submit receipt consumes the sent composer draft: "+Mode, async()=>{
	const Requests:any[]=[], http=bootstrap_http(), F=await mobile_fixture(async params=>{
		if(params.body) Requests.push(JSON.parse(params.body));return http(params);
	}), P=F.Instance, V=F.Views.get("codex-sidebar-view")!({});
	P.Remote.Url="https://example.test";P.Remote.Token="fixture";V.refresh_quote=()=>{};
	const text="在原句末尾加句号", before="定义核";
	V.Input={value:text};let label="";V.ComposePanel={Summary:{setText:(s:string)=>label=s}};V.refresh_compose_summary();assert.equal(label,"提问与发送 · 有草稿");
	P.Edits.Host.read_current=async()=>before;P.Edits.Host.protected_source=()=>false;
	P.Capture.Snapshot={Path:"original.md",Mode:"编辑",Kind:"选区",Text:before,SelectedText:before,Selection:{From:0,To:before.length},Mapping:"源文本",Heading:"",LineStart:0,LineEnd:0,Truncated:false,CapturedAt:"original-time",Version:await version_of(before)};
	const commit=P.commit_send_receipt.bind(P);
	P.commit_send_receipt=async(...args:any[])=>{
		const r=await commit(...args);
		P.handle_message({method:"turn/completed",params:{threadId:P.Session.ThreadId,turn:{...r.turn,status:"completed"}}});return r;
	};
	try{
		await V.send_input(Mode);await P.SaveQueue;
		assert.equal(Requests.filter(r=>r.method==="turn/start").length,1);
		const user=P.Session.Messages.find((m:any)=>m.Role==="user");
		assert.equal(user.CompletionStatus,"completed");assert.equal(P.operation_state(user.OperationId).Status,"completed");
		assert.equal(V.Input.value,"");assert.equal(V.DraftStore.load().Text,"");assert.equal(label,"提问与发送");
	}finally{P.onunload();}
});

test("the actual composer handler preserves drafts and quotes on rejected or superseded submissions", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, View = F.Views.get("codex-sidebar-view")!({});
	const Calls: any[] = [], Quote = { SessionId: P.Session.Id, MessageId: "answer", SelectedText: "片段", SourceText: "$x=1$", SelectedTruncated: false, SourceTruncated: false };
	View.Input = { value: "写入笔记" }; P.State.Settings.EditScope = "captured"; View.refresh_quote = () => {};
	P.AnswerQuote = Quote;
	P.send_chat = async (...Args: any[]) => { Calls.push(Args); return false; };
	try
	{
		await View.send_input("question"); assert.equal(View.Input.value, "写入笔记"); assert.equal(P.AnswerQuote, Quote);
		assert.equal(Calls[0][3].Mode, "question"); assert.equal(Calls[0][2], Quote);
		P.AnswerQuote = null; let Release!: (Value: boolean) => void;
		P.send_chat = async (...Args: any[]) => { Calls.push(Args); return new Promise<boolean>(Resolve => Release = Resolve); };
		const Pending = View.send_input("edit"); View.Input.value = "新的草稿"; Release(true); await Pending;
		assert.equal(View.Input.value, "新的草稿"); assert.deepEqual(JSON.parse(JSON.stringify(Calls[1][3])), { Mode: "edit", Scope: "captured", Role: "auto" });
		const Retyped = View.send_input("edit");
		View.Input.value = ""; View.composer_input_changed();
		View.Input.value = "新的草稿"; View.composer_input_changed(); Release(true); await Retyped;
		assert.equal(View.Input.value, "新的草稿", "same words entered again are a new draft"); assert.equal(View.DraftStore.load().Text, "新的草稿");
		P.send_chat = async () => true; await View.send_input("question"); assert.equal(View.Input.value, "");
	}
	finally { P.onunload(); }
});

for(const Mode of ["edit","question"]) test("click clears before handoff and retains a rejected draft separately from new typing: "+Mode, async()=>{
	const F=await mobile_fixture(), P=F.Instance, V=F.Views.get("codex-sidebar-view")!({}), Gate=deferred();
	V.refresh_quote=()=>{}; V.Input={value:"原文  "}; let n=0;
	P.send_chat=async(text:string)=>{n++;assert.equal(text,"原文  ");await Gate.Promise;return false;};
	try {
		const Pending=V.send_input(Mode);
		assert.equal(V.Input.value,""); assert.equal(V.DraftStore.load().Text,"");
		V.Input.value="新草稿"; V.composer_input_changed(); await V.send_input(Mode);
		Gate.resolve(); await Pending; assert.equal(n,1);
		assert.equal(V.Input.value,"新草稿"); assert.equal(V.DraftStore.load().Text,"新草稿");
		const Reopened=F.Views.get("codex-sidebar-view")!({}); Reopened.Input={value:""}; Reopened.refresh=()=>{}; Reopened.sync_draft();
		assert.equal(Reopened.Input.value,"新草稿"); const Saved=Reopened.HeldDrafts[0]; assert.equal(Saved.Text,"原文  ");
		Reopened.recover_held(Reopened.DraftStore,Saved); assert.equal(Reopened.Input.value,"新草稿");
		Reopened.Input.value=""; Reopened.composer_input_changed(); Reopened.recover_held(Reopened.DraftStore,Saved);
		assert.equal(Reopened.Input.value,"原文  "); assert.equal(Reopened.DraftStore.held().length,0); assert.equal(n,1);
	} finally { Gate.resolve(); P.onunload(); }
});

test("accepting and cancelling an answer quote immediately refreshes the explicit preview action", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, View = F.Views.get("codex-sidebar-view")!({});
	const States: boolean[] = []; let Cancel!: () => void;
	View.Input = { value: "" }; View.ComposePanel = { Summary: { setText: () => {} } };
	View.ComposeActions = { refresh: (_: boolean, __: boolean, Quoted: boolean) => States.push(Quoted) };
	View.QuoteElement = { empty: () => {}, createDiv: () => {}, createEl: () => {} };
	View.button = (_: any, Text: string, Callback: () => void) => { if(Text === "取消引用") { Cancel = Callback; } };
	try
	{
		View.refresh_quote(); assert.equal(States.at(-1), false);
		P.AnswerQuote = { SessionId: P.Session.Id, MessageId: "answer", SelectedText: "片段", SourceText: "$x$", SelectedTruncated: false, SourceTruncated: false };
		View.refresh_quote(); assert.equal(States.at(-1), true); assert.match(View.Input.placeholder, /Enter 提问/);
		Cancel(); assert.equal(P.AnswerQuote, null); assert.equal(States.at(-1), false);
	}
	finally { P.onunload(); }
});

test("ordinary mobile chat edits use the two-input skilled turn and the local confirmation writer; replay never changes to current focus", async () =>
{
	const Requests: any[] = [];
	const { Instance, Local, Required } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture"; Instance.Remote.Transport = "native";
	const Old = "证明: $1+1=3$.", New = "证明: $1+1=2$.", Before = "private-outside-snapshot\n\n" + Old + "\n\nkeep-tail";
	let Current = Before, Writes = 0;
	Instance.Edits.Host.read_current = async () => Current;
	Instance.Edits.Host.compare_write = async (_: string, Expected: string, Next: string) => { assert.equal(Current, Expected); Current = Next; Writes++; };
	const From = Before.indexOf(Old);
	const Source: any = { Path: "scratch.md", Mode: "编辑", Kind: "选区", Text: Old, SelectedText: Old, Selection: { From, To: From + Old.length }, Mapping: "源文本", Heading: "证明", LineStart: 2, LineEnd: 2, Truncated: false, CapturedAt: "original-time", Version: await version_of(Before) };
	try
	{
		assert.equal(await Instance.send_chat("请修正这段证明", Source, null, { Mode: "edit", Scope: "captured" }), true);
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.equal(Turn.params.input.length, 2); assert.equal(Turn.params.input[1].name, "math-writing");
		const Task = JSON.parse(Turn.params.input[0].text.split("任务:\n")[1]);
		assert.equal(Task.Action, "edit"); assert.equal(Task.Target.Before, null); assert.equal(Task.WriteUnit.Text, Old);
		assert.ok(!JSON.stringify(Requests).includes("private-outside-snapshot"));
		assert.equal(Writes, 0);
		const Out = JSON.stringify({ schemaVersion: 1, kind: "note-edit", status: "proposal", markdown: New, rationale: "仅纠正加法结果." });
		Instance.handle_message({ method: "item/completed", params: { threadId: "fixture-thread", turnId: "fixture-turn", item: { id: "edit-final", type: "agentMessage", phase: "final_answer", text: Out } } });
		Instance.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		await wait_for_edit(Instance);
		assert.equal(Instance.Edits.Store.Data.Writes.length, 1); assert.equal(Writes, 0);
		const Plan = Instance.Edits.Store.Data.Writes[0];
		await Promise.all([Instance.Edits.confirm(Plan.Id), Instance.Edits.confirm(Plan.Id)]);
		assert.equal(Writes, 1); assert.equal(Current, Before.replace(Old, New));
		await Instance.Edits.undo(Plan.Id); assert.equal(Current, Before);
		const User = Instance.Session.Messages.find((Value: any) => Value.Role === "user");
		Instance.Capture.Snapshot = { ...Source, Path: "unrelated.md", Text: "new-focus" };
		assert.equal(await Instance.resend_message(User.Id), true);
		const Replay = Instance.Session.Messages.findLast((Value: any) => Value.Role === "user");
		assert.equal(Replay.Task.Source.Path, "scratch.md"); assert.equal(Replay.Task.Source.CapturedAt, "original-time"); assert.notEqual(Replay.Task.Id, User.Task.Id);
		const Persisted = await open_edit_store({ getItem: Key => Local.get(Key) ?? null, setItem: () => {} }, "test", Databases.get(Local));
		assert.equal(Persisted.Data.Records.length, Instance.Edits.Store.Data.Records.length); await Persisted.close();
		assert.ok(!Local.has("codex-sidebar-edits:v2:test")); assert.ok(!JSON.stringify(Instance.State).includes("private-outside-snapshot"));
		assert.ok(Required.every(Name => ["obsidian", "@codemirror/state", "@codemirror/view"].includes(Name)));
	}
	finally { Instance.onunload(); }
});

test("integrated follow-ups use saved math snapshots on mobile send and resend without editing notes or original answers", async () =>
{
	const Requests: any[] = [];
	const { Instance: P } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture"; P.Remote.Transport = "native";
	const Source = "起点: $x^2$.\n\n$$\\int_0^1 x^2\\,dx=\\frac13$$\n\n结论: 积分为正.";
	const Original = { Id: "answer", Role: "assistant", Text: Source, CompletionStatus: "completed" };
	P.Session.Messages.push(Original);
	const OriginalSession = P.Session;
	const Quote = answer_quote(P.Session.Id, "answer", "∫₀¹ x² dx", Source, "completed");
	try
	{
		assert.equal(await P.send_chat("为什么这里除以3?", null, Quote), true);
		const Sent = P.Session.Messages.findLast((Value: any) => Value.Role === "user");
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.equal(Turn.params.input.length, 2); assert.equal(Turn.params.input[1].name, "math-writing");
		assert.equal(Turn.params.input[0].text, Sent.Prompt); assert.match(Sent.Prompt, /整合后的完整说明/);
		assert.equal(Sent.Quote.SourceText, Source); assert.equal(Sent.Task, undefined); assert.equal(Sent.Context, null);
		Quote.SourceText = "later mutation";
		P.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		P.Capture.Snapshot = { Path: "other-note.md", Text: "unrelated-new-focus" };
		assert.equal(await P.resend_message(Sent.Id, "这一步如何连接结论?"), true);
		const Replay = P.Session.Messages.findLast((Value: any) => Value.Role === "user");
		assert.equal(Replay.Quote.SourceText, Source); assert.equal(Replay.Quote.FollowupMode, "integrated-v1");
		assert.equal(Replay.Context, null); assert.match(Replay.Prompt, /^这一步如何连接结论\?/);
		assert.match(Replay.Prompt, /整合后的完整说明/); assert.ok(!Replay.Prompt.includes("unrelated-new-focus"));
		assert.equal(OriginalSession.Messages.find((Value: any) => Value.Id === "answer").Text, Source);
		assert.equal(OriginalSession.Messages.find((Value: any) => Value.Id === Sent.Id).Text, "为什么这里除以3?");
		assert.equal(P.Edits.Store.Data.Records.length, 0); assert.equal(P.Edits.Store.Data.Writes.length, 0);
	}
	finally { P.onunload(); }
});

test("question-only chat and answer quotes do not acquire edit tasks; missing skills prevent submission", async () =>
{
	const Requests: any[] = [];
	const { Instance } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	try
	{
		assert.equal(await Instance.send_chat("修改建议是什么", null, null, { Mode: "question" }), true);
		assert.equal(Instance.Session.Messages.find((Value: any) => Value.Role === "user").Task, undefined);
		assert.equal(Instance.Edits.Store.Data.Records.length, 0);
		Instance.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		const Quote = { SessionId: "old", MessageId: "old-answer", SelectedText: "回答片段", SourceText: "回答片段", SelectedTruncated: false, SourceTruncated: false };
		assert.equal(await Instance.send_chat("请修改这段回答的说法", null, Quote), true);
		assert.equal(Instance.Session.Messages.findLast((Value: any) => Value.Role === "user").Task, undefined);
		assert.equal(Instance.Edits.Store.Data.Records.length, 0);
	}
	finally { Instance.onunload(); }
	const Ordinary = bootstrap_http();
	const F = await mobile_fixture(async Params => JSON.parse(Params.body ?? "null")?.method === "skills/list" ? { status: 200, json: { data: [] } } : Ordinary(Params));
	F.Instance.Remote.Url = "https://example.test"; F.Instance.Remote.Token = "fixture";
	F.Instance.Edits.Host.read_current = async () => "原文";
	const Source: any = { Path: "scratch.md", Mode: "阅读", Kind: "当前位置", Text: "原文", SelectedText: "", Mapping: "源块", Heading: "", LineStart: 0, LineEnd: 0, Truncated: false, CapturedAt: "t", Version: await version_of("原文") };
	try
	{
		assert.equal(await F.Instance.send_chat("修改这里", Source, null, { Mode: "edit" }), false);
		assert.equal(F.Instance.Edits.Store.Data.Writes.length, 0);
		assert.match(F.Instance.Status, /math-writing|技能/);
		assert.equal(F.Instance.needs_math_setup,true);
		F.Instance.close_connection(); assert.equal(F.Instance.needs_math_setup,false);
	}
	finally { F.Instance.onunload(); }
});

test("ordinary edits respect host read-only metadata before model submission", async () =>
{
	const Requests: any[] = [];
	const { Instance } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	Instance.Edits.Host.read_current = async () => "教师原题";
	Instance.app.vault.getFileByPath = () => ({ path: "scratch.md" });
	Instance.app.metadataCache = { getFileCache: () => ({ frontmatter: { "codex-readonly": true } }) };
	const Source: any = { Path: "scratch.md", Mode: "阅读", Kind: "当前位置", Text: "教师原题", SelectedText: "", Mapping: "源块", Heading: "", LineStart: 0, LineEnd: 0, Truncated: false, CapturedAt: "t", Version: await version_of("教师原题") };
	try
	{
		assert.equal(await Instance.send_chat("帮我改一下", Source, null, { Mode: "edit" }), false);
		assert.equal(Requests.filter(Value => Value.method === "turn/start").length, 0);
		assert.equal(Instance.Edits.Store.Data.Records.length, 0);
		assert.match(Instance.Status, /只读/);
	}
	finally { Instance.onunload(); }
});

test("explicitly requesting a short proof preview produces a real preview before any client write", async () =>
{
	const Requests: any[] = [], Before = "# 原创微型第17题\n\n验证 $1+1=2$.\n\n#### 答案\n\n", Original = "#### 答案\n\n";
	const { Instance } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	let Current = Before, Writes = 0;
	Instance.Edits.Host.read_current = async () => Current;
	Instance.Edits.Host.compare_write = async (_: string, Expected: string, Next: string) => { assert.equal(Current, Expected); Current = Next; Writes++; };
	const Source: any = { Path: "scratch.md", Mode: "编辑", Kind: "选区", Text: "验证 $1+1=2$.", SelectedText: "验证 $1+1=2$.", Selection: { From: Before.indexOf("验证"), To: Before.indexOf("验证") + "验证 $1+1=2$.".length }, Mapping: "源文本", Heading: "第17题", LineStart: 2, LineEnd: 2, Truncated: false, CapturedAt: "original-time", Version: await version_of(Before) };
	try
	{
		assert.equal(await Instance.send_chat("写一个简短的17题证明上去, 只需包含思路", Source, null, { Mode: "edit", Scope: "ai", Role: "auto" }), true);
		const User = Instance.Session.Messages.find((Value: any) => Value.Role === "user");
		assert.equal(User.Task?.Action, "edit", "the writing request must enter the existing edit controller instead of plain chat");
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.equal(Turn.params.input.length, 2); assert.equal(Turn.params.input[1].name, "math-writing");
		assert.equal(User.Task.EditMode, "ai"); assert.equal(User.Task.Source.CapturedAt, "original-time");
		const Markdown = "#### 答案\n\n思路: 将两个单位相加, 得 $1+1=2$.\n\n";
		const Output = { schemaVersion: 1, kind: "note-edit", status: "proposal", original: Original, markdown: Markdown, rationale: "只填充第17题答案留白, 保留题面和相邻内容" };
		Instance.handle_message({ method: "item/completed", params: { threadId: "fixture-thread", turnId: "fixture-turn", item: { id: "proof-final", type: "agentMessage", phase: "final_answer", text: JSON.stringify(Output) } } });
		Instance.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		await wait_for_edit(Instance);
		const Plan = Instance.Edits.Store.Data.Writes[0];
		assert.ok(Plan); assert.equal(Plan.State, "preview"); assert.equal(Writes, 0); assert.equal(Current, Before);
		await Promise.all([Instance.Edits.confirm(Plan.Id), Instance.Edits.confirm(Plan.Id)]);
		assert.equal(Writes, 1); assert.equal(Current, Before.replace(Original, Markdown));
		await Instance.Edits.undo(Plan.Id); assert.equal(Current, Before);
		Instance.Capture.Snapshot = { ...Source, Path: "unrelated.md", Text: "different focus" };
		assert.equal(await Instance.resend_message(User.Id), true);
		const Replay = Instance.Session.Messages.findLast((Value: any) => Value.Role === "user");
		assert.equal(Replay.Task.Action, "edit"); assert.notEqual(Replay.Task.Id, User.Task.Id);
		assert.equal(Replay.Task.Source.Path, "scratch.md"); assert.equal(Replay.Task.Source.CapturedAt, "original-time");
	}
	finally { Instance.onunload(); }
});

test("the preview action adopts a previous proposal through an AI edit task even after an old read-only answer, keeping the host window and transport", async () =>
{
	const Requests: any[] = [], Before = "介绍段落\n\n计算 $1+1=3$.\n\n保留后文", Original = "$1+1=3$";
	const { Instance } = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	let Current = Before, Writes = 0;
	Instance.Edits.Host.read_current = async () => Current;
	Instance.Edits.Host.compare_write = async (_: string, Expected: string, Next: string) => { assert.equal(Current, Expected); Current = Next; Writes++; };
	const Source: any = { Path: "scratch.md", Mode: "编辑", Kind: "选区", Text: "介绍段落", SelectedText: "介绍段落", Selection: { From: 0, To: 4 }, Mapping: "源文本", Heading: "", LineStart: 0, LineEnd: 0, Truncated: false, CapturedAt: "original-time", Version: await version_of(Before) };
	try
	{
		Instance.Session.Messages.push({ Id: "old-readonly-reply", Role: "assistant", Text: "当前工具只读, 可把错误改为 $1+1=2$. 尚未写入." });
		assert.equal(await Instance.send_chat("将你这个笔记改动方案落地", Source, null, { Mode: "edit", Scope: "ai" }), true);
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.match(Turn.params.input[0].text, /任务:\n/, "adopting a proposal must submit a structured edit task instead of read-only chat");
		const Task = JSON.parse(Turn.params.input[0].text.split("任务:\n")[1]);
		assert.equal(Turn.params.input.length, 2); assert.equal(Turn.params.input[1].name, "math-writing"); assert.equal(Task.EditMode, "ai"); assert.equal(Task.Source.SelectedText, "介绍段落"); assert.equal(Task.Target.Before, null);
		const Output = { schemaVersion: 1, kind: "note-edit", status: "proposal", original: Original, markdown: "$1+1=2$", rationale: "只修正计算结果" };
		Instance.handle_message({ method: "item/completed", params: { threadId: "fixture-thread", turnId: "fixture-turn", item: { id: "ai-final", type: "agentMessage", phase: "final_answer", text: JSON.stringify(Output) } } });
		Instance.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		await wait_for_edit(Instance);
		const Plan = Instance.Edits.Store.Data.Writes[0]; assert.ok(Plan); assert.equal(Plan.Target.Range.From, Before.indexOf(Original)); assert.equal(Writes, 0);
		await Instance.Edits.confirm(Plan.Id); assert.equal(Writes, 1); assert.equal(Current, Before.replace(Original, "$1+1=2$"));
		assert.equal((Instance.State as any).Edits, undefined); assert.equal((Instance.State as any).Writes, undefined);
	}
	finally { Instance.onunload(); }
});

test("clearing note context refuses an already running source capture instead of reviving the preview", async () =>
{
	const F = await mobile_fixture(), View: any = new F.MarkdownView();
	F.Instance.app.vault.getFileByPath = () => null;
	Object.assign(View, { file: { path: "scratch.md" }, containerEl: { isConnected: true }, getViewType: () => "markdown", getMode: () => "source", getViewData: () => "abc", editor: { getSelection: () => "abc", getCursor: (Which: string) => ({ line: 0, ch: Which === "to" ? 3 : 0 }), posToOffset: (Pos: any) => Pos.ch, lineCount: () => 1 } });
	const Pending = F.Instance.Capture.capture("选区", View); F.Instance.clear_context();
	assert.equal(await Pending, null); assert.equal(F.Instance.Capture.Snapshot, null);
	const Fresh = await F.Instance.Capture.capture("选区", View); assert.equal(Fresh.SelectedText, "abc");
	F.Instance.onunload();
});

test("mobile native transport selection is device-local and reaches the same remote bootstrap without browser fetch", async () =>
{
	const Fixture = await mobile_fixture(bootstrap_http());
	const { Instance, Local, Required } = Fixture;
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture"; Instance.Remote.Transport = "native";
	Instance.save_remote_config();
	await Instance.ensure_connection();
	assert.equal(Instance.Models.length, 1);
	assert.equal(Fixture.browser_requests(), 0);
	assert.equal(JSON.parse(Local.get("codex-sidebar-remote:test")!).Transport, "native");
	assert.equal("Transport" in Instance.State.Settings, false);
	assert.ok(!Required.some(Value => Value.startsWith("node:") || Value === "electron"));
	Instance.onunload();
});

test("compiled client only sends Ultrafast through a bridge that explicitly supports it", async () =>
{
	for(const NewBridge of [false, true])
	{
		const Requests: any[] = [], Http = bootstrap_http();
		const { Instance: P } = await mobile_fixture(async Params =>
		{
			const R = await Http(Params), Body = Params.body ? JSON.parse(Params.body) : null;
			if(new URL(Params.url).pathname === "/info" && NewBridge) { (R.json as any).capabilities = { codexSpeedTiers: 1 }; }
			if(Body?.method === "model/list") { R.json.data[0].serviceTiers = [{ id: "priority", name: "Fast" }, { id: "ultrafast", name: "Ultrafast" }]; }
			if(Body?.method) { Requests.push(Body); }
			return R;
		});
		try
		{
			Object.assign(P.Remote, { Url: "https://example.test", Token: "fixture", Transport: "native" });
			await P.ensure_connection(); assert.equal(P.supports_ultrafast(), NewBridge);
			await P.update_run_settings("test-model", "low", "fast");
			assert.equal(P.State.Settings.Fast, true);
			if(NewBridge) { await P.update_run_settings("test-model", "low", "ultrafast"); assert.equal(P.State.Settings.Fast, false); }
			else { Object.assign(P.State.Settings, { Fast: false, Speed: "ultrafast" }); } // previously paired to a new bridge
			assert.equal(P.State.Settings.Speed, "ultrafast");
			assert.equal(await P.send_message("Original speed question", null), NewBridge);
			const Sends = Requests.filter(R => ["thread/start", "turn/start"].includes(R.method));
			assert.deepEqual(Sends.map(R => [R.method, R.params.serviceTier]), NewBridge ? [["thread/start", "ultrafast"], ["turn/start", "ultrafast"]] : []);
			if(!NewBridge) { assert.match(P.Status, /独立桥未确认支持 Ultrafast/); }
			else { assert.equal(P.State.Sync.Operations.at(-1).Input.Run.Speed, "ultrafast"); }
		}
		finally { P.onunload(); }
	}
});

test("built mobile entry loads and initializes without Node, Electron or desktop adapter calls", async () =>
{
	const { Instance, Files, Required } = await mobile_fixture();
	assert.equal(Instance.Remote.Enabled, true);
	assert.equal(Instance.State.Sessions.length, 1);
	assert.ok(Required.every(Name => ["obsidian", "@codemirror/state", "@codemirror/view"].includes(Name)));
	await Instance.persist();
	const Canonical = Instance.RemoteStatePath;
	assert.deepEqual([...Files.keys()].sort(), [Canonical, Canonical + ".save.stage.json", Canonical + ".save.journal.json", Canonical + ".last-committed.json"].sort());
	const Data = JSON.parse(Files.get(Canonical)!); assert.equal(Data.SchemaVersion, 2); assert.equal(JSON.stringify(Data.Sessions), JSON.stringify(Instance.State.Sessions));
	assert.equal(JSON.parse(Files.get(Canonical + ".save.journal.json")!).Status, "committed");
	assert.equal(Files.get(Canonical), Files.get(Canonical + ".last-committed.json")); Instance.onunload();
});

test("removed workbench stays inactive while old local records and task snapshots survive restart", async () =>
{
	const Local = new Map([["codex-sidebar-study:v1:test", "original-private-study-records"]]);
	const F = await mobile_fixture(undefined, { Local });
	const P = F.Instance;
	const Source = { Path: "scratch.md", Mode: "阅读", Kind: "选区", Text: "$x$", SelectedText: "$x$", Mapping: "源块", Heading: "", LineStart: 0, LineEnd: 0, Truncated: false, CapturedAt: "original-time" };
	const Task = { SchemaVersion: 1, Id: "old-exercise", Action: "exercise", Role: "lecture", Scope: "nearby-exercise", HintLevel: "on-demand", Source, Prerequisites: [], CreatedAt: "original-time", Request: "给一题" };
	P.Session.Messages.push({ Id: "old-question", Role: "user", Text: "给一题", Context: Source, Task });
	P.Session.Messages.push({ Id: "old-answer", Role: "assistant", Text: JSON.stringify({ schemaVersion: 1, kind: "symbols", statement: "解释 $x$", hints: ["看输入"], solution: null, verification: "unverified" }) });
	const History = JSON.stringify(P.State.Sessions), ActiveId = P.State.ActiveId;
	try
	{
		assert.equal(P.Study, undefined); assert.ok(!Object.keys(P).some(Key => /Study/.test(Key)));
		await P.resend_message("old-question");
		assert.equal(JSON.stringify(P.State.Sessions), History); assert.equal(P.State.ActiveId, ActiveId);
		for(const Action of ["explain", "symbols", "expand", "check", "exercise", "feedback", "solution", "sample", "chapter", "proposal"])
		{
			assert.equal(await P.send_message("旧学习请求", Source, null, { ...Task, Action }), false);
		}
		assert.equal(F.browser_requests(), 0); assert.equal(JSON.stringify(P.State.Sessions), History);
		assert.ok(F.Notices.some(Value => /旧版学习任务.*历史/.test(Value)));
		assert.equal(Local.get("codex-sidebar-study:v1:test"), "original-private-study-records");
		await P.persist();
	}
	finally { P.onunload(); }
	const Restart = await mobile_fixture(undefined, { Files: F.Files, Local });
	try
	{
		assert.equal(JSON.stringify(Restart.Instance.State.Sessions), History);
		assert.equal(Restart.Instance.State.ActiveId, ActiveId);
		assert.equal(Local.get("codex-sidebar-study:v1:test"), "original-private-study-records");
		assert.equal(Restart.Instance.Study, undefined);
	}
	finally { Restart.Instance.onunload(); }
});

test("plugin settings own note routing and modification scope, persist choices, and keep earlier chats on restart", async () =>
{
	const F = await mobile_fixture(), P = F.Instance;
	const Original = P.State.ActiveId;
	P.Session.Messages.push({ Id: "saved-answer", Role: "assistant", Text: "原回答 $x=1$." });
	try
	{
		F.Tabs[0].display();
		const Routing = F.Settings.find(Value => Value.Name === "随笔记切换会话");
		const Scope = F.Settings.find(Value => Value.Name === "修改范围");
		assert.ok(Routing && Scope);
		assert.equal(Routing.Controls[0].Type, "toggle"); assert.equal(Routing.Controls[0].Value, true);
		assert.equal(Scope.Controls[0].Type, "dropdown"); assert.deepEqual(Object.keys(Scope.Controls[0].Options).sort(), ["ai", "captured", "note"]);
		await Routing.Controls[0].Change(false);
		await Scope.Controls[0].Change("captured");
		assert.equal(P.NoteSessions.Data.Enabled, false); assert.equal(P.State.Settings.EditScope, "captured");
		source_view(F, "new.md", "new note"); F.emit("file-open"); await P.NoteSessions.flush();
		assert.equal(P.State.ActiveId, Original); assert.equal(P.State.Sessions.length, 1);
		F.Tabs[0].display();
		assert.equal(F.Settings.find(Value => Value.Name === "随笔记切换会话").Controls[0].Value, false);
		assert.equal(F.Settings.find(Value => Value.Name === "修改范围").Controls[0].Value, "captured");
		assert.ok(F.Settings.every(Value => !/学习工作台|课程清单|学习记录/.test(Value.Name)));
		await P.persist();
	}
	finally { P.onunload(); }
	const Restart = await mobile_fixture(undefined, { Files: F.Files, Local: F.Local });
	try
	{
		assert.equal(Restart.Instance.State.Settings.EditScope, "captured"); assert.equal(Restart.Instance.NoteSessions.Data.Enabled, false);
		assert.equal(Restart.Instance.Session.Messages[0].Text, "原回答 $x=1$."); assert.equal(Restart.Instance.State.ActiveId, Original);
		await Restart.Instance.set_note_sessions(true);
		source_view(Restart, "new.md", "new note"); Restart.emit("file-open"); await Restart.Instance.NoteSessions.flush();
		assert.notEqual(Restart.Instance.State.ActiveId, Original); assert.ok(Restart.Instance.State.Sessions.some((Value: any) => Value.Id === Original));
	}
	finally { Restart.Instance.onunload(); }
});

test("loading legacy state normalizes an absent or unsupported edit range without changing chat snapshots", async () =>
{
	for(const [Scope,Completion] of [[undefined,true],["all-vault",false],[null,undefined]])
	{
		const F = await mobile_fixture();
		assert.equal(F.Instance.State.Settings.Completion,false);
		F.Instance.Session.Messages.push({ Id: "saved", Role: "assistant", Text: "原文 $x=1$." });
		await F.Instance.persist(); F.Instance.onunload();
		const Path = `${F.Instance.manifest.dir}/remote-${F.Instance.Remote.CacheId}-state.json`, Data = JSON.parse(F.Files.get(F.Instance.RemoteStatePath)!); delete Data.SchemaVersion; Data.Settings.EditScope = Scope; Data.Settings.Completion = Completion;
		const History = JSON.stringify(Data.Sessions), LegacyRaw = JSON.stringify(Data), LegacyFiles = new Map([[Path, LegacyRaw]]);
		const Restart = await mobile_fixture(undefined, { Files: LegacyFiles, Local: F.Local });
		try
		{
			assert.equal(Restart.Instance.State.Settings.Completion,Completion ?? true);
			assert.equal(Restart.Instance.State.Settings.EditScope, "ai");
			assert.equal(JSON.stringify(Restart.Instance.State.Sessions), History);
			assert.equal(LegacyFiles.get(Path), LegacyRaw, "migration keeps the original legacy file unchanged");
			assert.ok([...LegacyFiles].some(([Key, Value]) => Key.startsWith(Path + ".pre-v2-") && Value === LegacyRaw));
			assert.equal(JSON.parse(LegacyFiles.get(Restart.Instance.RemoteStatePath + ".migration.json")!).Status, "committed");
			await Restart.Instance.persist(false); assert.equal(JSON.parse(LegacyFiles.get(Restart.Instance.RemoteStatePath)!).Settings.EditScope, "ai");
		}
		finally { Restart.Instance.onunload(); }
	}
});

test("mobile PDF turns upload only owned page images, preserve source on resend and reconnect, and keep raw images outside state", async () =>
{
	const Data = "data:image/jpeg;base64," + readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
	const Id = createHash("sha256").update(Data).digest("hex"), Requests: any[] = [], Cached = new Set<string>();
	const Ordinary = bootstrap_http();
	const { Instance } = await mobile_fixture(async Params =>
	{
		const Body = Params.body ? JSON.parse(Params.body) : null;
		if(Body) { Requests.push(Body); }
		if(Body?.method === "bridge/pdf-images")
		{
			if(Body.params.action === "put") { Cached.add(Body.params.id); }
			return { status: 200, json: Body.params.action === "has" ? { present: [...Cached], epoch: "fixture-epoch" } : {} };
		}
		if(Body?.method === "bridge/resume") { return { status: 200, json: null }; }
		return Ordinary(Params);
	});
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture"; Instance.Remote.Transport = "native";
	Instance.PdfImages = { get: async () => Data, clear: async () => {} };
	const Source: any = { Path: "original.pdf", Mode: "阅读", Kind: "当前位置", Text: "无文字层", SelectedText: "", Mapping: "PDF页图", Heading: "第 1 页", LineStart: null, LineEnd: null, Truncated: false, CapturedAt: "original-time", Version: "a".repeat(64), Pdf: { schemaVersion: 1, ReadOnly: true, PageCount: 3, Pages: [{ Number: 1, TextLayer: false, Image: { Id, ...jpeg_info(Data) } }] } };
	try
	{
		assert.equal(await Instance.send_message("解释扫描页", Source), true);
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.equal(Turn.params.input.length, 3); assert.equal(Turn.params.input[1].name, "math-writing");
		assert.deepEqual(Turn.params.input[2], { type: "image", url: "obsidian-pdf:" + Id });
		assert.equal(Requests.filter(Value => Value.method === "bridge/pdf-images" && Value.params.action === "put").length, 1);
		Instance.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "fixture-turn", status: "completed" } } });
		const Old = Instance.Session.Messages.find((Value: any) => Value.Role === "user");
		Instance.Capture.Snapshot = { ...Source, Path: "different.pdf", CapturedAt: "later-time" };
		assert.equal(await Instance.resend_message(Old.Id), true);
		assert.equal(Instance.Session.Messages.at(-1).Context.Path, "original.pdf");
		assert.equal(Instance.Session.Messages.at(-1).Context.CapturedAt, "original-time");
		Instance.handle_message({ method: "turn/completed", params: { threadId: Instance.Session.ThreadId, turn: { id: Instance.TurnId, status: "completed" } } });
		await Instance.reconnect();
		const Replay = Requests.filter(Value => Value.method === "thread/inject_items").find(Value => Value.params.items.some((Item: any) => Item.content.some((Part: any) => Part.type === "input_image")));
		assert.ok(Replay); assert.ok(JSON.stringify(Replay).includes("original-time"));
		assert.equal(JSON.stringify(Instance.State).includes("base64"), false);
		assert.equal(Requests.filter(Value => Value.state).some(Value => JSON.stringify(Value).includes("base64")), false);
		await Instance.persist();
	}
	finally { Instance.onunload(); }
});

test("PDF sends fail before turn submission when bridge capability, original page cache or image modality is absent", async () =>
{
	const Data = "data:image/jpeg;base64," + readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
	const Id = createHash("sha256").update(Data).digest("hex");
	for(const Case of ["bridge", "cache", "model"])
	{
		const Requests: any[] = [], Ordinary = bootstrap_http();
		const { Instance } = await mobile_fixture(async Params =>
		{
			const Body = Params.body ? JSON.parse(Params.body) : null;
			if(Body) { Requests.push(Body); }
			const Response = await Ordinary(Params);
			if(new URL(Params.url).pathname === "/info" && Case === "bridge") { delete Response.json.pdfPageImages; }
			if(Body?.method === "bridge/pdf-images") { Response.json = { present: [], epoch: "fixture" }; }
			if(Body?.method === "model/list" && Case === "model") { Response.json.data[0].inputModalities = ["text"]; }
			return Response;
		});
		Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
		Instance.PdfImages = { get: async () => { throw new Error("原图缺失"); } };
		const Source: any = { Path: "original.pdf", Mode: "阅读", Kind: "当前位置", Text: "无文字层", SelectedText: "", Mapping: "PDF页图", Heading: "页 1", LineStart: null, LineEnd: null, Truncated: false, CapturedAt: "original-time", Pdf: { schemaVersion: 1, ReadOnly: true, PageCount: 1, Pages: [{ Number: 1, TextLayer: false, Image: { Id, ...jpeg_info(Data) } }] } };
		try
		{
			assert.equal(await Instance.send_message("解释", Source), false);
			assert.equal(Requests.some(Value => Value.method === "turn/start"), false);
			assert.match(Instance.Status, Case === "bridge" ? /更新桥/ : Case === "cache" ? /原图缺失/ : /不支持图像/);
			const User = Instance.Session.Messages.find((Value: any) => Value.Role === "user"); assert.ok(User, "a preparation failure preserves the original question before network work");
			assert.equal(User.Context.Path, "original.pdf"); assert.equal(User.Context.CapturedAt, "original-time");
			const Op = Instance.operation_state(User.OperationId); assert.equal(Op.Status, "local"); assert.notEqual(Op.Attempted, true);
		}
		finally { Instance.onunload(); }
	}
});

test("mobile bootstrap displays received models while the following state save is pending", async () =>
{
	let Release: () => void = () => {};
	let Reached: () => void = () => {};
	const Pending = new Promise<void>(Resolve => { Release = Resolve; });
	const Saving = new Promise<void>(Resolve => { Reached = Resolve; });
	const { Instance } = await mobile_fixture(bootstrap_http());
	const Write = Instance.app.vault.adapter.write;
	Instance.app.vault.adapter.write = async (Path: string, Text: string) =>
	{
		if(Path === Instance.RemoteStatePath && JSON.parse(Text).Settings?.Model === "test-model")
		{
			Reached(); await Pending;
		}
		await Write(Path, Text);
	};
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	let RenderedModels = 0;
	Instance.refresh = () => { RenderedModels = Instance.Models.length; };
	const Work = Instance.ensure_connection();
	try
	{
		await Saving;
		assert.equal(Instance.Models.length, 1);
		assert.equal(RenderedModels, 1);
	}
	finally
	{
		Release(); await Work; Instance.Connection?.close();
	}
});

test("changing remote connection does not wait for an unresponsive old state sync", async () =>
{
	let Block = false;
	let Release: () => void = () => {};
	let Reached: () => void = () => {};
	const Pending = new Promise<void>(Resolve => { Release = Resolve; });
	const Saving = new Promise<void>(Resolve => { Reached = Resolve; });
	const { Instance, Files } = await mobile_fixture(bootstrap_http(async Params =>
	{
		if(Block && new URL(Params.url).pathname === "/state" && Params.method === "POST")
		{
			Reached(); await Pending;
		}
	}));
	Instance.Remote.Url = "https://old.test"; Instance.Remote.Token = "fixture";
	await Instance.ensure_connection();
	Instance.ensure_thread = async () => {};
	const OldPath = Instance.RemoteStatePath, OldData = Files.get(OldPath);
	Block = true;
	const Syncing = Instance.persist(); await Saving;
	let Reconfigured = false;
	const Configuring = Instance.configure_remote("https://new.test", "fixture").then(() => { Reconfigured = true; });
	try
	{
		await Promise.race([Configuring, new Promise<never>((_, Reject) => setTimeout(() => Reject(Error("new connection waited for old blocked network sync")), 250))]);
		assert.equal(Reconfigured, true);
		assert.equal(Instance.Remote.Url, "https://new.test");
		assert.ok(Files.has(OldPath));
		assert.notEqual(Instance.RemoteStatePath, OldPath); assert.ok(Files.has(Instance.RemoteStatePath));
		assert.equal(Files.get(OldPath), OldData, "late old synchronization does not overwrite either scope");
	}
	finally
	{
		Release(); await Syncing; await Configuring; Instance.Connection?.close();
	}
});

test("mobile network errors identify the failed operation without including credentials or body", async () =>
{
	const { Instance } = await mobile_fixture(async () => { throw new Error("请求超时"); });
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "private-fixture-token";
	await assert.rejects(Instance.remote_http("/rpc", "POST", { method: "model/list", params: { private: "private-fixture-body" } }), ErrorValue =>
	{
		const Message = (ErrorValue as Error).message;
		assert.match(Message, /远程 POST model\/list: 请求超时/);
		assert.ok(!Message.includes(Instance.Remote.Token));
		assert.ok(!Message.includes("private-fixture-body"));
		return true;
	});
});

test("a pending session state upload reports its preparation stage before any turn is submitted", async () =>
{
	let Release: () => void = () => {};
	let Reached: () => void = () => {};
	const Pending = new Promise<void>(Resolve => { Release = Resolve; });
	const Saving = new Promise<void>(Resolve => { Reached = Resolve; });
	const Operations: string[] = [];
	const { Instance } = await mobile_fixture(bootstrap_http(async Params =>
	{
		if(Params.body?.includes('"method"')) Operations.push(JSON.parse(Params.body).method);
		if(new URL(Params.url).pathname === "/state" && Params.method === "POST")
		{
			Reached(); await Pending;
		}
	}));
	Instance.Remote.Url = "https://example.test"; Instance.Remote.Token = "fixture";
	await Instance.ensure_connection();
	const Sending = Instance.send_message("fixture question", null);
	try
	{
		await Saving;
		assert.equal(Instance.Activity, "保存会话");
		assert.ok(!Operations.includes("turn/start"));
	}
	finally
	{
		Release(); await Sending; Instance.Connection?.close();
	}
});

test("session deletion persists only the reviewed chat removal, keeps edit records, and survives reopening", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Id = P.Session.Id;
	P.Session.Messages.push({ Id: "original-user", Role: "user", Text: "Original deletion fixture" });
	const Edits = P.Edits.Store.export_records(), Settings = JSON.stringify(P.State.Settings), Stamp = session_stamp(P.Session);
	await P.delete_session(Id, Stamp);
	assert.ok(!P.State.Sessions.some((S: any) => S.Id === Id)); assert.ok(P.State.Sessions.length); assert.deepEqual([...P.State.DeletedSessionIds], [Id]);
	assert.equal(P.Edits.Store.export_records(), Edits); assert.equal(JSON.stringify(P.State.Settings), Settings);
	const Saved = JSON.parse(F.Files.get(P.RemoteStatePath)!); assert.ok(!Saved.Sessions.some((S: any) => S.Id === Id)); assert.deepEqual(Saved.DeletedSessionIds, [Id]);
	P.onunload();
	const Restored = await mobile_fixture(undefined, { Files: F.Files, Local: F.Local });
	try { assert.ok(!Restored.Instance.State.Sessions.some((S: any) => S.Id === Id)); assert.deepEqual([...Restored.Instance.State.DeletedSessionIds], [Id]); }
	finally { Restored.Instance.onunload(); }
});

test("failed storage, a stale dialog, busy work and unsent drafts cannot delete session history", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Id = P.Session.Id;
	P.Session.Messages.push({ Id: "original-user", Role: "user", Text: "Original deletion fixture" });
	const Stamp = session_stamp(P.Session); P.Session.Messages[0].Text += " changed";
	await assert.rejects(P.delete_session(Id, Stamp), /已变化/);
	P.Busy = true; await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /正在(?:回复|准备、回复或核对提交)/); P.Busy = false;
	P.NoteSessions.Switching = true; await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /切换笔记/); P.NoteSessions.Switching = false;
	P.Connecting = Promise.resolve(); await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /正在连接/); P.Connecting = null;
	const View = F.Views.get("codex-sidebar-view")!({}); View.Input = { value: "Original unsent draft" }; P.app.workspace.getLeavesOfType = () => [{ view: View }];
	await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /草稿/); P.app.workspace.getLeavesOfType = () => [];
	const Before = JSON.stringify(P.State), Links = JSON.stringify(P.NoteSessions.Data);
	P.app.vault.adapter.write = async () => { throw new Error("original storage failure"); };
	await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /original storage failure/);
	assert.equal(JSON.stringify(P.State), Before); assert.equal(JSON.stringify(P.NoteSessions.Data), Links); assert.equal(P.SessionDeleting, false); P.onunload();
});

test("deletion serializes with other saves, rejects duplicate actions and never lets an old queued snapshot restore the chat", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Id = P.Session.Id, Write = P.app.vault.adapter.write;
	let Release!: () => void; const Wait = new Promise<void>(R => Release = R);
	P.app.vault.adapter.write = async (...Args: any[]) => { await Wait; return Write(...Args); };
	const Removing = P.delete_session(Id, session_stamp(P.Session)); await new Promise(R => setTimeout(R, 0));
	assert.equal(P.SessionDeleting, true); assert.ok(P.State.Sessions.some((S: any) => S.Id === Id));
	await assert.rejects(P.delete_session(Id, session_stamp(P.Session)), /正在删除/);
	assert.equal(await P.send_chat("Original question", null, null), false);
	P.State.Settings.Model = "original-updated-model"; const Saving = P.persist(false); Release();
	await Promise.all([Removing, Saving]);
	const Saved = JSON.parse(F.Files.get(P.RemoteStatePath)!); assert.ok(!Saved.Sessions.some((S: any) => S.Id === Id)); assert.equal(Saved.Settings.Model, "original-updated-model"); assert.equal(P.SessionDeleting, false); P.onunload();
});

test("a stale remote snapshot cannot revive an offline-deleted chat on reconnect", async () =>
{
	let Stale: any; const Ordinary = bootstrap_http(), Methods: string[] = [];
	const F = await mobile_fixture(async Params =>
	{
		if(Params.body) { const Body = JSON.parse(Params.body); if(Body.method) { Methods.push(Body.method); } }
		if(new URL(Params.url).pathname === "/state" && Params.method === "GET") { return { status: 200, json: { state: structuredClone(Stale), cursor: 0 } }; }
		return Ordinary(Params);
	});
	const P = F.Instance; P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	const Id = P.Session.Id; P.Session.Messages.push({ Id: "original-user", Role: "user", Text: "Original offline deletion fixture" });
	Stale = JSON.parse(JSON.stringify(P.State)); await P.delete_session(Id, session_stamp(P.Session));
	try
	{
		await P.ensure_connection(); assert.ok(!P.State.Sessions.some((S: any) => S.Id === Id)); assert.ok(P.State.DeletedSessionIds.includes(Id));
		assert.ok(!JSON.parse(F.Files.get(P.RemoteStatePath)!).Sessions.some((S: any) => S.Id === Id)); assert.ok(!Methods.includes("turn/start"));
	}
	finally { P.onunload(); }
});

test("deleting a note-bound conversation installs a stable empty replacement without modifying other chats or records", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Id = P.Session.Id;
	P.Session.Messages.push({ Id: "original-user", Role: "user", Text: "Original bound deletion" });
	P.NoteSessions.set_enabled(false); P.NoteSessions.observe("Original.md"); P.NoteSessions.bind_current(); P.NoteSessions.set_enabled(true); await P.NoteSessions.flush();
	const Edits = P.Edits.Store.export_records(); await P.delete_session(Id, session_stamp(P.Session));
	const Replacement = P.State.ActiveId; assert.notEqual(Replacement, Id); assert.equal(P.Session.Title, "Original"); assert.equal(P.Session.Messages.length, 0);
	assert.equal(P.NoteSessions.Data.Links.find((L: any) => L.Path === "Original.md").SessionId, Replacement); assert.equal(P.Edits.Store.export_records(), Edits);
	P.NoteSessions.observe("Other.md"); await P.NoteSessions.flush(); P.NoteSessions.observe("Original.md"); await P.NoteSessions.flush();
	assert.equal(P.State.ActiveId, Replacement); assert.ok(!P.State.Sessions.some((S: any) => S.Id === Id)); P.onunload();
});

test("remote state-sync failure preserves a locally committed deletion and reports the incomplete remote sync", async () =>
{
	let Fail = false; const Ordinary = bootstrap_http();
	const F = await mobile_fixture(async Params => { if(Fail && new URL(Params.url).pathname === "/state" && Params.method === "POST") { throw new Error("Original offline fixture"); } return Ordinary(Params); });
	const P = F.Instance; P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	try
	{
		await P.ensure_connection(); const Id = P.Session.Id, Stamp = session_stamp(P.Session); Fail = true;
		await P.delete_session(Id, Stamp); assert.ok(!P.State.Sessions.some((S: any) => S.Id === Id)); assert.ok(P.State.DeletedSessionIds.includes(Id));
		assert.ok(!JSON.parse(F.Files.get(P.RemoteStatePath)!).Sessions.some((S: any) => S.Id === Id)); assert.ok(F.Notices.some(N => N.includes("远程同步尚未完成")));
	}
	finally { P.onunload(); }
});

test("edit retention setting is device-local, defaults to one and persists never across restart", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, State = JSON.stringify(P.State);
	F.Tabs[0].display(); const Setting = F.Settings.find(S => S.Name === "修改与还原缓存保留轮数");
	assert.ok(Setting); assert.equal(Setting.Controls[0].Value, "1"); await Setting.Controls[0].Change("3"); assert.equal(P.Edits.Cache.Turns, 3);
	await Setting.Controls[0].Change("bad"); assert.equal(P.Edits.Cache.Turns, 3); await Setting.Controls[0].Change("永不"); assert.equal(P.Edits.Cache.Turns, 0);
	assert.equal(JSON.stringify(P.State), State); await P.Edits.Store.close(); P.onunload();
	const G = await mobile_fixture(undefined, { Files: F.Files, Local: F.Local });
	try { G.Tabs[0].display(); assert.equal(G.Settings.find(S => S.Name === "修改与还原缓存保留轮数").Controls[0].Value, "永不"); }
	finally { G.Instance.onunload(); }
});

test("actual plugin cache context counts completed dialogue once and excludes interruption, reasoning and other scopes", async () =>
{
	const F = await mobile_fixture(), P = F.Instance, Id = P.Session.Id;
	P.Session.Messages.push({ Id: "u", Role: "user", Text: "Original", TurnId: "t1", CompletionStatus: "completed" }, { Id: "a", Role: "assistant", Text: "Original", TurnId: "t1", CompletionStatus: "completed" }, { Id: "stop", Role: "assistant", Text: "Original", TurnId: "t2", CompletionStatus: "interrupted" }, { Id: "r", Role: "reasoning", Text: "Original", TurnId: "t3", CompletionStatus: "completed" });
	const C = P.edit_cache_context(); assert.deepEqual([...C.Turns], ["t1"]);
	assert.equal(P.edit_cache_context(JSON.stringify(["desktop", Id])), null);
	P.Session.ThreadId = "fixture-thread";
	P.handle_message({ method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: "t2", status: "failed" } } });
	assert.deepEqual([...P.edit_cache_context().Turns], ["t1"]); P.onunload();
});

test("a locally saved new question survives upload failure, read-only recovery and a fresh plugin instance without automatic inference", async () =>
{
	let FailUpload = true; const Requests: any[] = [], Ordinary = bootstrap_http();
	const Http = async (Params: any) =>
	{
		if(Params.body) { Requests.push(JSON.parse(Params.body)); }
		if(FailUpload && new URL(Params.url).pathname === "/state" && Params.method === "POST") { throw Error("fixture upload offline"); }
		return Ordinary(Params);
	};
	const F = await mobile_fixture(Http), P = F.Instance;
	P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	const Context = { Path: "Original.md", Mode: "阅读", Kind: "选区", Text: "固定 $X$, 定义 $[X,Y]=XY-YX$.", SelectedText: "$[X,Y]$", Mapping: "源块", Heading: "交换子", LineStart: 0, LineEnd: 0, Truncated: false, CapturedAt: "original-capture" };
	let Message: any;
	try
	{
		assert.equal(await P.send_chat("解释线性这一步", Context, null), false);
		Message = structuredClone(P.Session.Messages.find((M: any) => M.Role === "user")); assert.ok(Message.OperationId);
		assert.equal(Message.Context.Text, Context.Text); assert.equal(P.operation_state(Message.OperationId).Status, "local");
		assert.equal(Requests.filter(R => R.method === "turn/start").length, 0);
		const Saved = JSON.parse(F.Files.get(P.RemoteStatePath)!); assert.equal(Saved.Sessions.find((S: any) => S.Id === P.Session.Id).Messages[0].Prompt, Message.Prompt);
		FailUpload = false; await P.reconnect();
		assert.equal(P.Session.Messages.find((M: any) => M.Id === Message.Id).Prompt, Message.Prompt); assert.equal(P.operation_state(Message.OperationId).Status, "local");
		assert.equal(Requests.filter(R => R.method === "turn/start").length, 0); await P.persist(false);
	}
	finally { P.onunload(); }
	const R = await mobile_fixture(Http, { Files: F.Files, Local: F.Local });
	try
	{
		const Restored = R.Instance.Session.Messages.find((M: any) => M.Id === Message.Id);
		assert.equal(Restored.OperationId, Message.OperationId); assert.equal(Restored.Prompt, Message.Prompt); assert.equal(JSON.stringify(Restored.Context), JSON.stringify(Context));
		assert.equal(R.Instance.operation_state(Message.OperationId).Status, "local"); await R.Instance.ensure_connection();
		assert.equal(Requests.filter(Q => Q.method === "turn/start").length, 0); assert.equal(R.Instance.Session.Messages.filter((M: any) => M.Id === Message.Id).length, 1);
	}
	finally { R.Instance.onunload(); }
});

test("cancelling connection preparation preserves the actual composer draft, quote and saved intent while late metadata cannot submit", async () =>
{
	const Gate = deferred(), Reached = deferred(), Requests: any[] = [], Ordinary = bootstrap_http();
	const F = await mobile_fixture(async Params =>
	{
		if(Params.body) { Requests.push(JSON.parse(Params.body)); }
		if(new URL(Params.url).pathname === "/info") { Reached.resolve(); await Gate.Promise; }
		return Ordinary(Params);
	}), P = F.Instance, View = F.Views.get("codex-sidebar-view")!({});
	P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	const Quote = { SessionId: P.Session.Id, MessageId: "original-answer", SelectedText: "核对分配律", SourceText: "固定 X, 展开交换子并核对加法及数乘.", SelectedTruncated: false, SourceTruncated: false };
	P.AnswerQuote = Quote; View.Input = { value: "展开这一步" }; View.refresh_quote = () => {};
	const Sending = View.send_input("question");
	try
	{
		await Reached.Promise; assert.equal(View.Input.value, ""); assert.equal(P.CanStop, true); await P.stop_turn(); await Sending;
		assert.equal(View.Input.value, "展开这一步"); assert.equal(P.AnswerQuote, Quote);
		const User = P.Session.Messages.find((M: any) => M.Role === "user"); assert.ok(User); assert.equal(P.operation_state(User.OperationId).Status, "cancelled");
		Gate.resolve(); await wait_until(() => !P.Connecting, "late metadata completes only its read-only connection work");
		assert.equal(Requests.filter(R => R.method === "turn/start").length, 0); assert.equal(View.Input.value, "展开这一步"); assert.equal(P.AnswerQuote, Quote);
		const Draft = JSON.parse(F.Local.get(View.DraftStore.Key)!); assert.equal(Draft.Text, "展开这一步"); assert.equal(Draft.Quote.SourceText, Quote.SourceText);
	}
	finally { Gate.resolve(); await Sending; P.onunload(); }
});

test("a lost turn receipt remains unknown across reconnect and restart and cannot be explicitly resumed as an unattempted send", async () =>
{
	let Submissions = 0, SavedAtPost: any, Fixture: Awaited<ReturnType<typeof mobile_fixture>>; const Ordinary = bootstrap_http();
	const Http = async (Params: any) =>
	{
		const Request = Params.body ? JSON.parse(Params.body) : null;
		if(Request?.method === "turn/start") { Submissions++; SavedAtPost = JSON.parse(Fixture.Files.get(Fixture.Instance.RemoteStatePath)!).Sync.Operations.find((O: any) => O.Id === Request.id); throw Error("fixture response lost after submission"); }
		return Ordinary(Params);
	};
	const F = await mobile_fixture(Http), P = F.Instance; P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	Fixture = F;
	let Id = "", Prompt = "";
	try
	{
		assert.equal(await P.send_chat("核对 $[X,X]=0$", null, null), true, "unknown submission is accepted locally, never reported as not sent");
		const Message = P.Session.Messages.find((M: any) => M.Role === "user"); Id = Message.OperationId; Prompt = Message.Prompt;
		assert.equal(P.operation_state(Id).Status, "submission-unknown"); assert.equal(P.operation_state(Id).Attempted, true); assert.equal(Submissions, 1);
		assert.equal(SavedAtPost.Attempted, true, "attempt marker must be durable before the transport receives turn/start"); assert.equal(SavedAtPost.Status, "submission-unknown"); assert.equal(SavedAtPost.Request.input[0].text, Prompt);
		P.handle_message({ method: "bridge/recovering", params: { message: "核对已提交操作" } }); assert.equal(P.RuntimeState.Stage, "recovering");
		await assert.rejects(P.stop_turn(), /旧桥不支持操作状态查询/); assert.equal(P.operation_state(Id).Status, "submission-unknown"); assert.equal(P.operation_state(Id).Attempted, true); assert.equal(Submissions, 1);
		assert.ok(!F.Notices.some(N => /准备已取消/.test(N))); P.handle_message({ method: "bridge/recovered", params: {} }); assert.equal(P.RuntimeState.Stage, "submission-unknown");
		await P.reconnect(); assert.equal(Submissions, 1); await assert.rejects(P.resume_operation(Id), /未知|盲目/); await P.persist(false);
	}
	finally { P.onunload(); }
	const R = await mobile_fixture(Http, { Files: F.Files, Local: F.Local });
	try
	{
		assert.equal(R.Instance.operation_state(Id).Status, "submission-unknown"); assert.equal(R.Instance.Session.Messages.find((M: any) => M.OperationId === Id).Prompt, Prompt);
		await R.Instance.ensure_connection(); await assert.rejects(R.Instance.resume_operation(Id), /未知|盲目/); assert.equal(Submissions, 1);
	}
	finally { R.Instance.onunload(); }
});

test("an unloaded old scope stores its late turn receipt separately and never changes a newly opened connection scope", async () =>
{
	const Gate = deferred(), Reached = deferred(), Ordinary = bootstrap_http(); let Submissions = 0;
	const Http = async (Params: any) =>
	{
		if(Params.body && JSON.parse(Params.body).method === "turn/start") { Submissions++; Reached.resolve(); await Gate.Promise; }
		return Ordinary(Params);
	};
	const F = await mobile_fixture(Http), P = F.Instance; P.Remote.Url = "https://old.test"; P.Remote.Token = "fixture";
	const Sending = P.send_chat("原连接问题", null, null); await Reached.Promise;
	const OldPath = P.RemoteStatePath, OldConfig = F.Local.get("codex-sidebar-remote:test")!, User = structuredClone(P.Session.Messages.find((M: any) => M.Role === "user"));
	P.onunload(); await Sending;
	const OldRaw = F.Files.get(OldPath), Config = JSON.parse(OldConfig); Config.CacheId = randomUUID(); Config.Url = "https://new.test"; Config.Server = ""; Config.Cursor = 0; F.Local.set("codex-sidebar-remote:test", JSON.stringify(Config));
	const Current = await mobile_fixture(Http, { Files: F.Files, Local: F.Local }), B = Current.Instance;
	try
	{
		B.Session.Messages.push({ Id: "new-scope-question", Role: "user", Text: "新连接本机记录" }); await B.persist(false);
		const NewRaw = F.Files.get(B.RemoteStatePath), NewState = JSON.stringify(B.State); Gate.resolve();
		await wait_until(() => [...F.Files].some(([K, V]) => K.startsWith(OldPath + ".receipt-") && JSON.parse(V).Record?.TurnId === "fixture-turn"), "old receipt is retained under its original canonical path");
		assert.equal(F.Files.get(B.RemoteStatePath), NewRaw); assert.equal(JSON.stringify(B.State), NewState); assert.equal(F.Files.get(OldPath), OldRaw); assert.equal(Submissions, 1);
	}
	finally { Gate.resolve(); B.onunload(); }
	F.Local.set("codex-sidebar-remote:test", OldConfig);
	const Restored = await mobile_fixture(Http, { Files: F.Files, Local: F.Local });
	try
	{
		const Original = Restored.Instance.Session.Messages.find((M: any) => M.Id === User.Id); assert.equal(Original.Prompt, User.Prompt); assert.equal(Original.TurnId, "fixture-turn");
		assert.equal(Restored.Instance.operation_state(User.OperationId).TurnId, "fixture-turn"); assert.equal(Submissions, 1);
	}
	finally { Restored.Instance.onunload(); }
});

test("background events and duplicate versioned checkpoints stay in their original session and old completion cannot stop a newer turn", async () =>
{
	const Requests: any[] = [], F = await mobile_fixture(bootstrap_http(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } })), P = F.Instance;
	P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	try
	{
		assert.equal(await P.send_chat("解释交换子的线性", null, null), true);
		const A = P.Session, ThreadId = A.ThreadId, TurnId = P.TurnId, OperationId = A.Messages[0].OperationId;
		const B = { Id: "other-session", Title: "另一个会话", ThreadId: null, Messages: [{ Id: "b-original", Role: "user", Text: "保持本会话" }] }; P.State.Sessions.push(B); P.State.ActiveId = B.Id; P.restore_runtime();
		const BBefore = JSON.stringify(B), VisibleStatus = P.Status;
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: ThreadId, turnId: TurnId, itemId: "a-answer", delta: "固定 X" } });
		const Checkpoint = { Id: "a-answer", Role: "assistant", TurnId, Text: "固定 X 后, 展开 $[X,Y+Z]$ 核对线性.", CompletionStatus: "completed", SyncVersion: { Revision: 2, Digest: createHash("sha256").update("original complete checkpoint").digest("hex"), Origin: "original-bridge" } };
		for(let I = 0; I < 2; I++) { P.handle_message({ method: "bridge/message-updated", params: { threadId: ThreadId, sessionId: A.Id, message: Checkpoint } }); }
		P.handle_message({ method: "bridge/message-updated", params: { threadId: ThreadId, sessionId: A.Id, message: { ...Checkpoint, Text: "旧部分稿", CompletionStatus: undefined, SyncVersion: { ...Checkpoint.SyncVersion, Revision: 1 } } } });
		assert.equal(A.Messages.filter((M: any) => M.Id === Checkpoint.Id).length, 1); assert.equal(A.Messages.find((M: any) => M.Id === Checkpoint.Id).Text, Checkpoint.Text);
		const Completed = { method: "turn/completed", params: { threadId: ThreadId, turn: { id: TurnId, status: "completed" } } };
		P.handle_message(Completed); P.handle_message(Completed);
		assert.equal(JSON.stringify(B), BBefore); assert.equal(P.Status, VisibleStatus); assert.equal(P.Busy, false); assert.equal(P.operation_state(OperationId).Status, "completed");
		assert.deepEqual([...P.edit_cache_context(JSON.stringify([P.Remote.CacheId, A.Id])).Turns], [TurnId]);
		P.State.ActiveId = A.Id; P.restore_runtime(); assert.equal(await P.send_chat("继续说明齐次性", null, null), true, JSON.stringify({ Status: P.Status, Runtime: P.RuntimeState, Busy: P.Busy, Switching: P.NoteSessions?.Switching, Operations: P.State.Sync?.Operations.map((O: any) => ({Id:O.Id,Status:O.Status,Conflicts:O.Conflicts?.map((C: any) => C.Reason)})) }));
		const NewTurn = P.TurnId; assert.notEqual(NewTurn, TurnId); assert.equal(P.Busy, true);
		P.handle_message(Completed); assert.equal(P.TurnId, NewTurn, "a duplicate old completion must not clear the active newer turn"); assert.equal(P.Busy, true); assert.equal(P.RuntimeState.Stage, "generating");
		assert.equal(Requests.filter(R => R.method === "turn/start").length, 2); await P.SaveQueue;
	}
	finally { P.onunload(); }
});

test("cancelling during real protocol2 input-blob chunks stops remaining chunks and never reaches inference submission", async () =>
{
	const Directory = mkdtempSync(join(tmpdir(), "codex-mobile-chunk-original-")), Skill = join(Directory, "SKILL.md"), Token = "original-mobile-test-".repeat(3); writeFileSync(Skill, "Original integration acceptance skill");
	let Submits = 0; const Gate = deferred(), Reached = deferred(), Posts: any[] = [];
	const Bridge = new RemoteBridge({ Port: 0, Cli: "mock", Cwd: Directory, Vault: "test", ObsidianCli: "mock", StateDir: join(Directory, "state"), Clients: [{ Id: "original-mobile", Hash: token_hash(Token) }] }, () => ({
		async request(Method: string)
		{
			if(Method === "account/read") { return { account: { type: "chatgpt" } }; }
			if(Method === "model/list") { return { data: [{ model: "original-model", displayName: "Original", defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low" }] }], nextCursor: null }; }
			if(Method === "skills/list") { return { data: [{ cwd: Directory, skills: [{ name: "math-writing", path: Skill, enabled: true }] }] }; }
			if(Method === "thread/start") { return { model: "original-model", thread: { id: "original-chunk-thread", ephemeral: true, path: null, turns: [] } }; }
			if(Method === "turn/start") { Submits++; return { turn: { id: "original-chunk-turn", status: "inProgress" } }; }
			return {};
		}, send() {}, close() {}
	}));
	const Port = await Bridge.listen(); let F: Awaited<ReturnType<typeof mobile_fixture>> | undefined, InputId = "";
	try
	{
		F = await mobile_fixture(async Params =>
		{
			const Path = new URL(Params.url).pathname, Body = Params.body ? JSON.parse(Params.body) : null;
			if(Body) { Posts.push({ Path, Body }); }
			if(Path === "/sync/blob" && Body?.index === 0 && F?.Instance.State.Sync?.Operations[0])
			{
				InputId = await content_digest(F.Instance.State.Sync.Operations[0].Input);
				if(Body.id === InputId) { assert.ok(Body.count > 1); Reached.resolve(); await Gate.Promise; }
			}
			const Response = await fetch(`http://127.0.0.1:${Port}${new URL(Params.url).pathname}${new URL(Params.url).search}`, { method: Params.method, headers: { Authorization: "Bearer " + Token }, ...(Params.body ? { body: Params.body } : {}) });
			return { status: Response.status, json: await Response.json() };
		});
		const P = F.Instance; P.Remote.Url = "https://fixture.test"; P.Remote.Token = Token; P.Remote.Transport = "native";
		P.Session.EffectiveModel = "original-model"; P.Session.Usage = { modelContextWindow: 800000 };
		const Sending = P.send_chat("原创交换子算例. ".repeat(3200), null, null);
		try
		{
			await Promise.race([Reached.Promise, Sending.then(() => { throw Error("input upload did not reach a multi-chunk operation: " + P.Status); })]);
			assert.equal(P.RuntimeState.Stage, "preparing"); await P.stop_turn(); await Sending;
			const User = P.Session.Messages.find((M: any) => M.Role === "user"); assert.equal(P.operation_state(User.OperationId).Status, "cancelled"); assert.equal(P.operation_state(User.OperationId).Attempted, false);
			Gate.resolve(); await new Promise(R => setTimeout(R, 30));
			assert.equal(Posts.filter(Q => Q.Path === "/sync/blob" && Q.Body.id === InputId).length, 1); assert.equal(Posts.filter(Q => Q.Path === "/operations").length, 0); assert.equal(Submits, 0);
			const Saved = JSON.parse(F.Files.get(P.RemoteStatePath)!); assert.equal(Saved.Sessions.find((S: any) => S.Id === P.Session.Id).Messages.find((M: any) => M.Id === User.Id).Prompt, User.Prompt);
		}
		finally { Gate.resolve(); await Sending; P.onunload(); }
	}
	finally { Gate.resolve(); F?.Instance.Connection?.close(); await Bridge.close(); assert.ok(resolve(Directory).startsWith(resolve(tmpdir()) + sep)); rmSync(Directory, { recursive: true }); }
});

test("returning to a conversation with an unknown submission restores its pending runtime instead of permitting another turn", async () =>
{
	let Submissions = 0; const Ordinary = bootstrap_http(), F = await mobile_fixture(async Params =>
	{
		if(Params.body && JSON.parse(Params.body).method === "turn/start") { Submissions++; throw Error("original unknown receipt"); }
		return Ordinary(Params);
	}), P = F.Instance; P.Remote.Url = "https://example.test"; P.Remote.Token = "fixture";
	try
	{
		assert.equal(await P.send_chat("原未知问题", null, null), true); const Id = P.Session.Id, OperationId = P.Session.Messages[0].OperationId;
		await P.choose_session(); assert.notEqual(P.Session.Id, Id); assert.equal(P.RuntimeState.Stage, "idle");
		await P.choose_session(Id); assert.equal(P.operation_state(OperationId).Status, "submission-unknown");
		assert.equal(P.RuntimeState.Stage, "submission-unknown", "choosing the old session must restore its operation-derived state");
		assert.equal(await P.send_chat("不能在未知旧回合上再提交", null, null), false); assert.equal(Submissions, 1); assert.equal(P.Session.Messages.filter((M: any) => M.Role === "user").length, 1);
	}
	finally { P.onunload(); }
});

test("actual conflict confirmation keeps pending evidence on disk failure and only resolves after durable save", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	try
	{
		P.Remote.Enabled = false;
		const S = P.Session, Local = { Id: "conflict-a", Role: "assistant", Text: "Original local proof" }, Remote = { ...Local, Text: "Original remote proof" };
		S.Messages = [Local];
		const C = { Key: JSON.stringify([S.Id, Local.Id]), Reason: "Original conflict", Local: structuredClone(Local), Remote };
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Operations: [], Conflicts: [C] };
		await P.persist(false);
		const Write = P.app.vault.adapter.write;
		P.app.vault.adapter.write = async () => { throw Error("Original disk failure"); };
		const Failed = P.resolve_message_conflict(C.Key, "remote");
		F.Modals.at(-1)!.Buttons.find((B: any) => B.text === "确认采用此消息版本").click();
		await assert.rejects(Failed, /disk failure/);
		assert.equal(P.Session.Messages[0].Text, Local.Text); assert.equal(P.State.Sync.Conflicts.length, 1); assert.equal(P.State.Sync.Resolutions?.length ?? 0, 0);
		P.app.vault.adapter.write = Write;
		const Accepted = P.resolve_message_conflict(C.Key, "remote");
		F.Modals.at(-1)!.Buttons.find((B: any) => B.text === "确认采用此消息版本").click(); await Accepted;
		assert.equal(P.Session.Messages[0].Text, Remote.Text); assert.equal(P.State.Sync.Conflicts.length, 0); assert.equal(P.State.Sync.Resolutions.length, 1);
		const Disk = JSON.parse(F.Files.get(".obsidian/plugins/codex-sidebar/desktop-state-v2.json")!);
		assert.equal(Disk.Sync.Resolutions[0].Conflict.Local.Text, Local.Text); assert.equal(Disk.Sessions.find((V: any) => V.Id === S.Id).Messages[0].Text, Remote.Text);
	}
	finally { P.onunload(); }
});

test("actual stream finalization rejects late deltas and saves exact final text after checkpoint coalescing", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	try
	{
		P.Remote.Enabled = false; P.Session.ThreadId = "original-stream"; P.Busy = true; P.TurnId = "original-turn";
		for(let I = 0; I < 400; I++) { P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-stream", turnId: "original-turn", itemId: "a", delta: "original".repeat(32) } }); }
		P.handle_message({ method: "item/completed", params: { threadId: "original-stream", turnId: "original-turn", item: { id: "a", type: "agentMessage", phase: "final_answer", text: "Final exact $x=1$" } } });
		P.handle_message({ method: "turn/completed", params: { threadId: "original-stream", turn: { id: "original-turn", status: "completed" } } });
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-stream", turnId: "original-turn", itemId: "a", delta: "must not return" } });
		await P.persist(false); assert.equal(P.Session.Messages[0].Text, "Final exact $x=1$");
		assert.equal(JSON.parse(F.Files.get(".obsidian/plugins/codex-sidebar/desktop-state-v2.json")!).Sessions[0].Messages[0].Text, "Final exact $x=1$");
		assert.ok(P.Checkpoints.Stats.checkpoints <= 3, "only actually fulfilled checkpoints count; terminal can supersede pending deltas");
	}
	finally { P.onunload(); }
});

test("queued old checkpoints cannot persist a future terminal operation before its final body is durable", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	const Canonical = ".obsidian/plugins/codex-sidebar/desktop-state-v2.json";
	try
	{
		P.Remote.Enabled = false;
		const S = P.Session;
		S.Messages = [{ Id: "original-answer", Role: "assistant", Text: "A", TurnId: "original-turn" }];
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Conflicts: [], Operations: [{ Id: "original-operation", Scope: "desktop:test", SessionId: S.Id, MessageId: "original-question", Input: { Prompt: "Original proof" }, Digest: "original-digest", Status: "running", Attempted: true, TurnId: "original-turn" }] };
		await P.persist(false);
		const Gate = deferred(), Blocked = P.Writes.enqueue(() => Gate.Promise);
		const Old = P.persist_snapshot(P.State, false, P.state_target(), "original-stream-checkpoint");
		S.Messages[0].Text = "AB"; S.Messages[0].CompletionStatus = "completed"; P.State.Sync.Operations[0].Status = "completed";
		const Write = P.app.vault.adapter.write;
		P.app.vault.adapter.write = async (Path: string, Text: string) =>
		{
			if(Path === Canonical + ".save.stage.json" && JSON.parse(Text).Sessions.some((V: any) => V.Messages.some((M: any) => M.Text === "AB"))) { throw Error("Original final staging failure"); }
			await Write(Path, Text);
		};
		const Final = P.persist(false), Rejected = assert.rejects(Final, /final staging failure/);
		Gate.resolve(); await Blocked; await Old; await Rejected;
		const Durable = JSON.parse(F.Files.get(Canonical)!);
		assert.equal(Durable.Sessions.find((V: any) => V.Id === S.Id).Messages[0].Text, "A");
		assert.equal(Durable.Sync.Operations[0].Status, "running", "future operation status must not cross its body persistence barrier");
		assert.equal(JSON.parse(F.Files.get(Canonical + ".last-committed.json")!).Sync.Operations[0].Status, "running");
		P.app.vault.adapter.write = Write;
		await P.persist(false);
		const FinalDisk = JSON.parse(F.Files.get(Canonical)!);
		assert.equal(FinalDisk.Sessions.find((V: any) => V.Id === S.Id).Messages[0].Text, "AB");
		assert.equal(FinalDisk.Sync.Operations[0].Status, "completed");
	}
	finally { P.onunload(); }
});

test("a queued pre-confirmation snapshot cannot separate a durable conflict decision from its chosen message", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	const Canonical = ".obsidian/plugins/codex-sidebar/desktop-state-v2.json", Committed: any[] = [];
	try
	{
		P.Remote.Enabled = false;
		const S = P.Session, Local = { Id: "original-conflict", Role: "assistant", Text: "Original local" }, Remote = { ...Local, Text: "Original chosen remote" };
		S.Messages = [Local]; const C = { Key: JSON.stringify([S.Id, Local.Id]), Reason: "Original conflict", Local: structuredClone(Local), Remote };
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Operations: [], Conflicts: [C] };
		await P.persist(false);
		const Write = P.app.vault.adapter.write;
		P.app.vault.adapter.write = async (Path: string, Text: string) => { await Write(Path, Text); if(Path === Canonical) { Committed.push(JSON.parse(Text)); } };
		const Gate = deferred(), Blocked = P.Writes.enqueue(() => Gate.Promise), Resolving = P.resolve_message_conflict(C.Key, "remote");
		F.Modals.at(-1)!.Buttons.find((B: any) => B.text === "确认采用此消息版本").click();
		for(let I = 0; I < 100 && P.Writes.pending < 2; I++) { await new Promise(Resolve => setTimeout(Resolve, 1)); }
		assert.equal(P.Writes.pending, 2, "confirmation must be queued before the older snapshot");
		const Stale = P.persist(false); Gate.resolve(); await Blocked; await Stale; await Resolving;
		assert.ok(Committed.some(V => V.Sync.Resolutions?.length === 1));
		for(const V of Committed.filter(V => V.Sync.Resolutions?.length === 1))
		{
			assert.equal(V.Sessions.find((Entry: any) => Entry.Id === S.Id).Messages[0].Text, Remote.Text, "every durable resolution must retain its chosen body, including intermediate crash points");
		}
	}
	finally { P.onunload(); }
});

test("late history hydration cannot reverse a newer session choice or resend the new session's same message id", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	try
	{
		P.Remote.Enabled = false;
		const A = P.Session, B = { Id: "second-original", Title: "Second", ThreadId: null, Messages: [{ Id: "same-id", Role: "user", Text: "B distinct original" }] };
		A.Messages = [{ Id: "same-id", Role: "user", Text: "A original source" }]; P.State.Sessions.push(B);
		const Gate = deferred(); P.ensure_session_history = async (Id: string) => { if(Id === A.Id) { await Gate.Promise; } };
		const Choosing = P.choose_session(A.Id); await P.choose_session(B.Id); Gate.resolve(); await Choosing;
		assert.equal(P.State.ActiveId, B.Id);
		P.State.ActiveId = A.Id;
		const ResendGate = deferred(); P.ensure_session_history = async () => { await ResendGate.Promise; };
		const Resending = P.resend_message("same-id"); P.State.ActiveId = B.Id; ResendGate.resolve();
		await assert.rejects(Resending, /会话已切换/); assert.equal(P.State.Sessions.length, 2); assert.equal(P.Session.Messages[0].Text, B.Messages[0].Text);
	}
	finally { P.onunload(); }
});

test("a conflict confirmation queued behind another resolution must not resolve removed pending evidence again", async () =>
{
	const F = await mobile_fixture(bootstrap_http()), P = F.Instance;
	try
	{
		P.Remote.Enabled = false; const S = P.Session, Local = { Id: "a", Role: "assistant", Text: "Original local" }, Remote = { ...Local, Text: "Original remote" };
		S.Messages = [Local]; const C = { Key: JSON.stringify([S.Id, Local.Id]), Reason: "Original conflict", Local, Remote };
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Operations: [], Conflicts: [C] };
		const Gate = deferred(), Blocked = P.Writes.enqueue(() => Gate.Promise), Resolving = P.resolve_message_conflict(C.Key, "remote");
		F.Modals.at(-1)!.Buttons.find((B: any) => B.text === "确认采用此消息版本").click();
		P.State.Sync.Conflicts = []; Gate.resolve(); await Blocked;
		await assert.rejects(Resolving, /冲突已变化/); assert.equal(P.Session.Messages[0].Text, Local.Text); assert.equal(P.State.Sync.Resolutions?.length ?? 0, 0);
	}
	finally { P.onunload(); }
});

import { ComposerDraftStore } from "../src/composer-draft";
import { combine_pdf_image } from "../src/composer-material";

test("original end-to-end: PDF text plus image and long-tail quote survive draft restart, partial continuation, preview, confirmation and safe undo", async()=>
{
	const Requests:any[]=[];
	const Before="设 $f(t)=t^2$.\n\n积分结果为 $1/2$.",After=Before.replace("1/2","1/3");
	const F=await mobile_fixture(async Params=>
	{
		if(Params.method==="GET"){return {status:200,json:{data:[{id:"original-model"}]}};}
		Requests.push(JSON.parse(Params.body));
		const Text=Requests.length===1?"由 $[H,E]=2E$，下一步尚未完成":Requests.length===2?"完整说明：代入矩阵乘法，结论为 $[H,E]=2E$.":JSON.stringify({schemaVersion:1,kind:"note-edit",status:"proposal",markdown:After,rationale:"沿原路线仅修正积分值"});
		return {status:200,json:{id:"original-response-"+Requests.length,model:"actual-original-model",choices:[{finish_reason:Requests.length===1?"length":"stop",message:{content:Text}}],usage:{completion_tokens:19}}};
	});
	const P=F.Instance,Key="original-fixture-key";let Current=Before,Writes=0;
	try
	{
		await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original-model",Vision:true},Key);
		P.Edits.Host.read_current=async()=>Current;P.Edits.Host.compare_write=async(_:string,Expected:string,Next:string)=>{assert.equal(Current,Expected);Current=Next;Writes++;};
		const Original="设 H=diag(1,-1)，E=E12。\\n\\n"+"step a=b.\n\n".repeat(3000)+"$$[H,E]=2E$$";
		P.Session.Messages.push({Id:"original-proof",Role:"assistant",Text:Original,CompletionStatus:"completed"});
		const Quote=answer_quote(P.Session.Id,"original-proof","[H,E]=2E",Original,"completed",{Range:{From:Original.length-14,To:Original.length},Mapping:"source-blocks"});
		const Data="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
		const Image=await P.PdfImages.put(Data),Version="a".repeat(64);
		const Selection:any={Path:"original.pdf",Mode:"阅读",Kind:"选区",Text:"设 H 是对角矩阵",SelectedText:"设 H 是对角矩阵",Mapping:"PDF文本层",Heading:"公式条件",LineStart:null,LineEnd:null,CapturedAt:"original-time",Truncated:false,Version,PdfTarget:{Kind:"text",Page:1,Values:[0,0,0,8]}};
		const Supplement:any={...Selection,SelectedText:"",PdfTarget:{Kind:"rect",Page:1,Values:[10,10,30,30]},Pdf:{schemaVersion:1,ReadOnly:true,PageCount:1,Pages:[{Number:1,TextLayer:false,Image}]}};
		const Context=combine_pdf_image(Selection,Supplement);
		const Store=new ComposerDraftStore({getItem:K=>F.Local.get(K)??null,setItem:(K,V)=>{F.Local.set(K,V);}},P.draft_scope(),P.Session.Id);
		Store.save("附上新条件，解释最后一步",{Context,Quote,ContextOrigin:"explicit"},0);
		const Restored=Store.load()!;assert.deepEqual(Restored.Context,Context);assert.deepEqual(Restored.Quote,Quote);
		assert.equal(await P.send_chat(Restored.Text,Restored.Context,Restored.Quote,{MaterialOrigin:Restored.ContextOrigin}),true,P.Status);
		for(let I=0;I<200&&(P.Busy||P.BackendSaveBlocked);I++){await new Promise(R=>setTimeout(R,5));}
		const Partial=P.Session.Messages.at(-1);assert.equal(Partial.CompletionStatus,"partial");assert.equal(Partial.Phase,"commentary");assert.equal(Writes,0);assert.equal(P.CompletedTurns.size,0);
		const Sent=P.Session.Messages.findLast((M:any)=>M.Role==="user");assert.deepEqual(Sent.Context,Context);assert.deepEqual(Sent.Quote,Quote);assert.match(Sent.Prompt,/设 H 是对角矩阵/);
		const Wire=Requests[0].messages.at(-1).content;assert.equal(Wire.filter((C:any)=>C.type==="image_url").length,1);assert.equal(Wire[0].text,Sent.Prompt);
		assert.equal(await P.continue_answer(Partial.Id),true);for(let I=0;I<200&&(P.Busy||P.BackendSaveBlocked);I++){await new Promise(R=>setTimeout(R,5));}
		const Continued=P.Session.Messages.findLast((M:any)=>M.Role==="user");assert.equal(Continued.ContinuesMessageId,Partial.Id);assert.equal(P.State.Sync.Operations.find((O:any)=>O.Id===Continued.OperationId).Input.ContinuesMessageId,Partial.Id);assert.notEqual(Continued.OperationId,Sent.OperationId);assert.equal(P.Session.Messages.find((M:any)=>M.Id===Partial.Id).CompletionStatus,"partial");
		const Source:any={Path:"original.md",Mode:"编辑",Kind:"选区",Text:Before,SelectedText:Before,Selection:{From:0,To:Before.length},Mapping:"源文本",Heading:"",LineStart:0,LineEnd:2,Truncated:false,CapturedAt:"original-time",Version:await version_of(Before)};
		assert.equal(await P.send_chat("最小修正积分",Source,null,{Mode:"edit",Scope:"captured"}),true);await wait_for_edit(P);assert.equal(Writes,0);
		const Plan=P.Edits.Store.Data.Writes[0];assert.ok(Plan,JSON.stringify({Status:P.Status,Edit:P.Edits.Error,Requests:Requests.length,Last:P.Session.Messages.at(-1)}));await P.Edits.confirm(Plan.Id);assert.equal(Current,After);await P.Edits.undo(Plan.Id);assert.equal(Current,Before);assert.equal(Writes,2);
		assert.equal(P.Session.Messages.find((M:any)=>M.Id==="original-proof").Text,Original);assert.ok(!JSON.stringify([...F.Files.values(),...F.Local.values()]).includes(Key));
	}
	finally{P.onunload();}
});

test("native buffered stop releases UI and late body is archived to the original operation after model switching",async()=>
{
	let Release!:(V:any)=>void,Posts=0;
	const F=await mobile_fixture(async Params=>Params.method==="GET"?{status:200,json:{data:[{id:"one"},{id:"two"}]}}:(Posts++,await new Promise(R=>{Release=R;}))),P=F.Instance;
	try
	{
		await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"one"},"original-stop-key");
		assert.equal(await P.send_message("Original pending proof",null),true);for(let I=0;I<100&&!Release;I++){await new Promise(R=>setTimeout(R,2));}
		const Operation=P.State.Sync.Operations[0];await P.stop_turn();assert.equal(P.Busy,false);assert.equal(P.Runtime.Stage,"idle");assert.equal(Operation.Status,"submission-unknown");
		await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"two"},"");
		Release({status:200,json:{id:"late-original",choices:[{finish_reason:"stop",message:{content:"Actual late proof"}}],usage:{completion_tokens:12}}});
		for(let I=0;I<100&&![...F.Files.keys()].some(K=>K.includes(".receipt-"));I++){await new Promise(R=>setTimeout(R,3));}
		assert.equal(Posts,1);assert.equal(P.State.Settings.Model,"two");assert.equal(P.CompletedTurns.size,0);assert.ok([...F.Files.keys()].some(K=>K.includes(".receipt-")));
	}
	finally{P.onunload();}
});

test("configured Responses-only models keep protocol at default/high/default, reuse memory key and preserve same-endpoint history",async()=>
{
	const Requests:any[]=[];
	const F=await mobile_fixture(async Params=>
	{
		assert.equal(Params.method,"POST");assert.equal(Params.url,"https://opencode.ai/inference/go/openai/v1/responses");Requests.push(JSON.parse(Params.body));
		return {status:200,json:{id:"original-response-"+Requests.length,status:"completed",output:[{type:"message",role:"assistant",content:[{type:"output_text",text:"Original complete proof"}]}]}};
	}),P=F.Instance;
	const Profile={Kind:"api",Provider:"opencode",Model:"responses-only",Protocol:"responses"},Catalog=[{Id:"responses-only",Protocol:"responses",Reasoning:{Format:"responses",Efforts:["high"]}}];
	try
	{
		await P.start_backend(Profile,"original-shared-memory-key",Catalog);const SessionId=P.Session.Id;
		for(const Effort of ["","high",""])
		{
			await P.update_run_settings("responses-only",Effort,false);assert.equal(await P.send_message("Original proof",null),true);
			for(let I=0;I<100&&P.Busy;I++){await new Promise(R=>setTimeout(R,2));}
		}
		assert.equal(Requests.length,3);assert.equal(Requests[0].reasoning,undefined);assert.equal(Requests[1].reasoning.effort,"high");assert.equal(Requests[2].reasoning,undefined);
		assert.ok(P.State.Sync.Operations.every((O:any)=>O.Input.Run.Backend.Protocol==="responses"));
		const OldConnection=P.Connection,OldState=P.State;P.AnswerQuote={SelectedText:"original draft",SourceText:"original",SessionId,MessageId:"saved"};
		await assert.rejects(P.start_backend({...Profile,Provider:"compatible",Base:"https://new-endpoint.invalid/v1"},""),/API Key/);
		assert.equal(P.Connection,OldConnection);assert.equal(P.State,OldState);assert.equal(P.AnswerQuote.SelectedText,"original draft");
		await P.start_backend({...Profile,Model:"responses-two"},"",[...Catalog,{Id:"responses-two",Protocol:"responses"}]);
		assert.equal(P.Session.Id,SessionId);assert.equal(P.Session.Messages.length,6);assert.equal(P.Backend.Model,"responses-two");
	}
	finally{P.onunload();}
});

test("actual host checkpoint retries one async readback failure without a new delta and clears its unsaved notice",async()=>
{
	const F=await mobile_fixture(bootstrap_http()),P=F.Instance;
	try
	{
		P.Remote.Enabled=false;P.Session.ThreadId="original-async-thread";P.Checkpoints.Interval=5;P.Checkpoints.ByteLimit=1;
		const Write=P.app.vault.adapter.write;let Failures=0;
		P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(Path.endsWith(".save.stage.json")&&Text.includes("original async proof")&&!Failures++){await new Promise(R=>setTimeout(R,3));throw Error("original async write failure");}return Write(Path,Text);};
		P.handle_message({method:"item/agentMessage/delta",params:{threadId:P.Session.ThreadId,turnId:"original-turn",itemId:"a",delta:"original async proof $x=1$"}});
		for(let I=0;I<100&&(P.Checkpoints.pending||!F.Files.has(".obsidian/plugins/codex-sidebar/desktop-state-v2.json"));I++){await new Promise(R=>setTimeout(R,4));}
		assert.equal(P.Checkpoints.Stats.failed,1);assert.equal(P.Checkpoints.Stats.checkpoints,1);assert.equal(P.Checkpoints.pending,0);
		assert.equal(JSON.parse(F.Files.get(".obsidian/plugins/codex-sidebar/desktop-state-v2.json")!).Sessions[0].Messages[0].Text,"original async proof $x=1$");
		assert.match(P.Status,/已保存/);
	}
	finally{P.onunload();}
});

for(const Scenario of ["next-turn","deleted-session"])
{
	test("late API evidence survives original thread replacement: "+Scenario,async()=>
	{
		let Release!:(V:any)=>void,Posts=0;
		const F=await mobile_fixture(async Params=>
		{
			if(Params.method==="GET"){return {status:200,json:{data:[{id:"original"}]}};}
			if(++Posts===1){return new Promise(R=>{Release=R;});}
			return {status:200,json:{choices:[{finish_reason:"stop",message:{content:"New turn complete"}}]}};
		}),P=F.Instance;
		try
		{
			await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"original-late-key");
			const SessionId=P.Session.Id;await P.send_message("Old proof",null);for(let I=0;I<100&&!Release;I++){await new Promise(R=>setTimeout(R,2));}
			const Id=P.State.Sync.Operations[0].Id;await P.stop_turn();
			if(Scenario==="next-turn")
			{
				assert.equal(await P.send_message("New proof",null),true);for(let I=0;I<100&&P.Busy;I++){await new Promise(R=>setTimeout(R,2));}
			}
			else
			{
				P.State.DeletedSessionIds=[SessionId];P.State.Sessions=[{Id:"retained",Title:"Other",ThreadId:null,Messages:[]}];P.State.ActiveId="retained";
			}
			Release({status:200,json:{id:"original-late-response",choices:[{finish_reason:"stop",message:{content:"Old late full proof"}}],usage:{completion_tokens:23}}});
			for(let I=0;I<100&&P.State.Sync.Operations.find((O:any)=>O.Id===Id).Status!=="completed";I++){await new Promise(R=>setTimeout(R,3));}
			const O=P.State.Sync.Operations.find((O:any)=>O.Id===Id);assert.equal(O.Status,"completed");assert.equal(O.Result.backend.result.Text,"Old late full proof");assert.equal(O.Result.backend.result.Metadata.Usage[0].OutputTokens,23);
			if(Scenario==="next-turn"){const R=P.Session.Messages.find((M:any)=>M.Text==="Old late full proof");assert.equal(R.ArchivedOnly,true);assert.equal(P.CompletedTurns.size,1);assert.equal(P.Session.Messages.find((M:any)=>M.Text==="New turn complete").CompletionStatus,"completed");}
			else{assert.equal(O.SessionDeleted,true);assert.equal(P.State.Sessions.some((S:any)=>S.Id===SessionId),false);assert.equal(P.CompletedTurns.size,0);}
		}
		finally{P.onunload();}
	});
}

test("syntactically valid but partial edit JSON never creates an applicable preview",async()=>
{
	const Before="原积分值 $1/2$",After="原积分值 $1/3$";
	const F=await mobile_fixture(async Params=>Params.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:{status:200,json:{choices:[{finish_reason:"length",message:{content:JSON.stringify({schemaVersion:1,kind:"note-edit",status:"proposal",markdown:After,rationale:"Original local correction"})}}]}}),P=F.Instance;
	try
	{
		await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"original-partial-edit-key");let Writes=0;P.Edits.Host.read_current=async()=>Before;P.Edits.Host.compare_write=async()=>{Writes++;};
		const Source:any={Path:"original.md",Kind:"选区",Mode:"编辑",Text:Before,SelectedText:Before,Selection:{From:0,To:Before.length},Mapping:"源文本",Heading:"",LineStart:0,LineEnd:0,CapturedAt:"original-time",Truncated:false,Version:await version_of(Before)};
		assert.equal(await P.send_chat("最小修正",Source,null,{Mode:"edit",Scope:"captured"}),true);
		for(let I=0;I<100&&(!P.Edits.Error||P.Busy);I++){await new Promise(R=>setTimeout(R,3));}
		assert.equal(P.Session.Messages.at(-1).CompletionStatus,"partial");assert.equal(P.Edits.Store.Data.Writes.length,0);assert.equal(Writes,0);assert.match(P.Edits.Error,/中断|失败/);
	}
	finally{P.onunload();}
});

test("R01 final backend staging failure retries storage without any new delta and survives cold restart",async()=>
{
 let Posts=0,Attempts=0,SessionId="";
 const F=await mobile_fixture(async Params=>Params.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,{status:200,json:{id:"original-receipt",choices:[{finish_reason:"stop",message:{content:"原创证明：由三角不等式得到 $|x|-|y|\\le |x-y|$."}}],usage:{prompt_tokens:21,completion_tokens:13}}})),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-only");SessionId=P.Session.Id;
  const Write=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>
  {
   if(Path.endsWith(".save.stage.json")&&JSON.parse(Text).Sessions?.some((S:any)=>S.Messages.some((M:any)=>M.Role==="assistant"&&M.CompletionStatus==="completed"))){Attempts++;if(Attempts===1){await new Promise(R=>setTimeout(R,2));throw Error("original once-only final staging failure");}}
   return Write(Path,Text);
  };
  assert.equal(await P.send_message("解释逆三角不等式",null),true);
  for(let I=0;I<800&&!P.Session.Messages.some((M:any)=>M.Role==="assistant"&&M.CompletionStatus==="completed");I++){await new Promise(R=>setTimeout(R,5));}
  assert.ok(Attempts>=2,`final save attempts=${Attempts}, pending=${P.Checkpoints.pending}, busy=${P.Busy}`);
  const Reply=P.Session.Messages.find((M:any)=>M.Role==="assistant"&&M.CompletionStatus==="completed");assert.ok(Reply);assert.equal(P.Busy,false);assert.equal(Posts,1);assert.equal(P.CompletedTurns.size,1);assert.equal(Reply.BackendResult.Metadata.Usage[0].InputTokens,21);
  await P.SaveQueue;
 }
 finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
 const G=await mobile_fixture(undefined,{Files:F.Files,Local:F.Local});
 try{const S=G.Instance.State.Sessions.find((S:any)=>S.Id===SessionId);assert.ok(S?.Messages.some((M:any)=>M.Role==="assistant"&&M.CompletionStatus==="completed"));assert.ok(G.Instance.State.Sync.Operations[0].Result.backend.result.Metadata.Receipts.length);assert.equal(Posts,1);}finally{G.Instance.onunload();}
});

test("R04 a hundred unflushed host deltas do not clone whole 10000-message history",async()=>
{
 let Copies=0;const F=await mobile_fixture(bootstrap_http(),{Clone:((V:any)=>{if(V?.Sessions&&V?.Settings){Copies++;}return structuredClone(V);}) as typeof structuredClone}),P=F.Instance;
 try
 {
  const S=P.Session;S.ThreadId="original-perf-thread";S.Messages=Array.from({length:10000},(_,I)=>({Id:"history-"+I,Role:I%2?"assistant":"user",Text:"原创相近引理 "+I}));
  S.Messages.push({Id:"stream",Role:"assistant",Text:"",TurnId:"original-perf-turn"});P.MessagesById.invalidate?.(S);Copies=0;
  for(let I=0;I<100;I++){P.handle_message({method:"item/agentMessage/delta",params:{threadId:S.ThreadId,turnId:"original-perf-turn",itemId:"stream",delta:"x"}});}
  assert.equal(P.Checkpoints.pending,1);assert.equal(Copies,0,`100 unflushed deltas copied the whole state ${Copies} times`);
  await P.Checkpoints.flush();assert.ok(Copies<=2,`one checkpoint cloned state ${Copies} times`);
 }
 finally{P.onunload();}
});

test("R04 host benchmark records clones CPU memory and persistence at 100 and 10000 messages",{skip:process.env.CODEX_R04_BENCH!=="1"},async()=>
{
 for(const Size of [100,10000])
 {
  let Copies=0,Bytes=0,Saves=0;const F=await mobile_fixture(bootstrap_http(),{Clone:((V:any)=>{if(V?.Sessions&&V?.Settings){Copies++;}return structuredClone(V);}) as typeof structuredClone}),P=F.Instance;
  try
  {
   const S=P.Session;S.ThreadId="bench-thread";S.Messages=Array.from({length:Size},(_,I)=>({Id:"bench-"+I,Role:I%2?"assistant":"user",Text:"原创计算 "+I+" $[H,E]=2E$.".repeat(24)}));S.Messages.push({Id:"bench-stream",Role:"assistant",Text:"",TurnId:"bench-turn"});
   const Write=P.app.vault.adapter.write;P.app.vault.adapter.write=async(Path:string,Text:string)=>{Saves++;Bytes+=Buffer.byteLength(Text);return Write(Path,Text);};
   global.gc?.();const Heap=process.memoryUsage().heapUsed,CPU=process.cpuUsage(),Start=performance.now();Copies=0;
   for(let I=0;I<100;I++){P.handle_message({method:"item/agentMessage/delta",params:{threadId:S.ThreadId,turnId:"bench-turn",itemId:"bench-stream",delta:"x"}});}
   const UnflushedCopies=Copies,DeltaMs=performance.now()-Start,DeltaCPU=process.cpuUsage(CPU),Peak=process.memoryUsage().heapUsed;
   await P.Checkpoints.flush();console.log("R04_BENCH "+JSON.stringify({size:Size,deltas:100,unflushedCopies:UnflushedCopies,totalCopies:Copies,checkpointExecutions:P.Checkpoints.Stats.attempts,successfulCheckpoints:P.Checkpoints.Stats.checkpoints,adapterWrites:Saves,writtenUtf8Bytes:Bytes,deltaMs:DeltaMs,cpuUserUs:DeltaCPU.user,cpuSystemUs:DeltaCPU.system,heapGrowthBytes:Peak-Heap,bundle:process.env.CODEX_R04_LABEL??"candidate"}));
  }finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
 }
});

test("R01 persistent final storage failure keeps copyable evidence and manual retry settles once",async()=>
{
 let Posts=0,Fail=true,Attempts=0;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,{status:200,json:{id:"receipt-manual",choices:[{finish_reason:"stop",message:{content:"原创完整说明 $[H,E]=2E$."}}],usage:{completion_tokens:17}}})),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(Fail&&Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"')){Attempts++;throw Error("original sustained storage failure");}return W(Path,Text);};
  await P.send_message("证明交换子等式",null);for(let I=0;I<700&&Attempts<4;I++){await new Promise(R=>setTimeout(R,5));}
  assert.equal(Attempts,4);assert.equal(P.Busy,false);assert.equal(P.Runtime.Stage,"idle");assert.equal(P.PendingBackendSaves.length,1);assert.match(P.PendingBackendSaves[0].Text,/原创完整说明/);assert.equal(P.CompletedTurns.size,0);assert.equal(await P.send_message("不能掩盖未保存结果的新推理",null),false);assert.equal(Posts,1);
  const OriginalId=P.State.ActiveId;P.State.Sessions.push({Id:"other-session",Title:"另一会话",Messages:[]});P.State.ActiveId="other-session";assert.equal(P.BackendSaveBlocked,false);assert.equal(P.PendingBackendSaves.length,0);await assert.rejects(P.export_conversations(),/尚未保存/);P.State.ActiveId=OriginalId;assert.equal(P.BackendSaveBlocked,true);
  const E=structuredClone(P.BackendSaves.values[0].Value.Event);P.Session.Messages.push({Id:"later-local-message",Role:"user",Text:"后来保留的本机内容"});Fail=false;await P.retry_backend_saves();
  assert.equal(P.PendingBackendSaves.length,0);assert.equal(P.CompletedTurns.size,1);assert.ok(P.Session.Messages.some((M:any)=>M.Id==="later-local-message"));assert.equal(P.Session.Messages.filter((M:any)=>M.Id===E.itemId).length,1);
  P.handle_message({method:"backend/result",params:E});await P.retry_backend_saves();assert.equal(P.CompletedTurns.size,1);assert.equal(Posts,1);
 }finally{Fail=false;P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R01 final staging readback failure retries the original evidence without inference",async()=>
{
 let Posts=0,Failed=false;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,{status:200,json:{id:"readback-receipt",choices:[{finish_reason:"stop",message:{content:"原创 $x^2\\ge0$."}}]}})),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");const Read=P.app.vault.adapter.read;
  P.app.vault.adapter.read=async(Path:string)=>{const Text=await Read(Path);if(!Failed&&Path.endsWith(".save.stage.json")&&Text?.includes('"CompletionStatus":"completed"')){Failed=true;throw Error("original asynchronous readback failure");}return Text;};
  await P.send_message("说明平方非负",null);for(let I=0;I<400&&!P.Session.Messages.some((M:any)=>M.CompletionStatus==="completed");I++){await new Promise(R=>setTimeout(R,5));}
  assert.equal(Failed,true);assert.equal(Posts,1);assert.equal(P.CompletedTurns.size,1);assert.equal(P.BackendSaves.pending,0);
 }finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R01 retry after deleting the original session retains operation evidence without resurrection",async()=>
{
 let Fail=true;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:{status:200,json:{id:"deleted-receipt",choices:[{finish_reason:"stop",message:{content:"不得复活的原答案"}}]}}),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(Fail&&Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"'))throw Error("original fail before deletion");return W(Path,Text);};
  await P.send_message("原问题",null);for(let I=0;I<100&&!P.PendingBackendSaves.length;I++){await new Promise(R=>setTimeout(R,5));}
  const Id=P.Session.Id;P.State.DeletedSessionIds=[Id];P.State.Sessions=[{Id:"kept-new-session",Title:"保留的新会话",ThreadId:null,Messages:[]}];P.State.ActiveId="kept-new-session";Fail=false;await P.retry_backend_saves();
  assert.equal(P.State.Sessions.some((S:any)=>S.Id===Id),false);assert.equal(P.State.Sync.Operations[0].SessionDeleted,true);assert.match(P.State.Sync.Operations[0].Result.backend.result.Text,/原答案/);assert.equal(P.CompletedTurns.size,0);
 }finally{Fail=false;P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R01 changing backend archives the pending answer only under its original binding",async()=>
{
 let Fail=true,Posts=0;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,{status:200,json:{id:"original-scope",choices:[{finish_reason:"stop",message:{content:"原作用域的答案"}}]}})),P=F.Instance;
 try
 {
  const A={Kind:"api",Provider:"compatible",Base:"https://one.invalid/v1",Model:"original"},B={...A,Base:"https://two.invalid/v1"};await P.start_backend(A,"fixture-key");const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(Fail&&Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"'))throw Error("original scope final failure");return W(Path,Text);};
  await P.send_message("保留原作用域",null);for(let I=0;I<100&&!P.PendingBackendSaves.length;I++)await new Promise(R=>setTimeout(R,5));const Original=P.Session.Id;
  await P.start_backend(B,"fixture-key-two");Fail=false;await P.retry_backend_saves();assert.equal(P.Session.Messages.length,0);assert.equal(Posts,1);assert.equal(P.CompletedTurns.size,0);assert.ok([...F.Files.keys()].some(K=>K.includes(".receipt-")));
  await P.start_backend(A,"");assert.equal(P.Session.Id,Original);assert.ok(P.Session.Messages.some((M:any)=>M.Role==="assistant"&&/原作用域/.test(M.Text)&&M.ArchivedOnly));assert.equal(Posts,1);
 }finally{Fail=false;P.onunload();await P.SaveQueue?.catch(()=>{});}
});

for(const Point of ["canonical","backup","committed-journal"])
{
 test("R01 final persistence resumes after "+Point+" failure",async()=>
 {
  let Failed=false,Armed=false,Posts=0;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,{status:200,json:{id:"transaction-"+Point,choices:[{finish_reason:"stop",message:{content:"原创事务完整回答"}}]}})),P=F.Instance;
  try
  {
   await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");const W=P.app.vault.adapter.write;
   P.app.vault.adapter.write=async(Path:string,Text:string)=>
   {
    if(Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"'))Armed=true;
    if(Armed&&!Failed&&((Point==="canonical"&&Path.endsWith("-state-v2.json"))||(Point==="backup"&&Path.endsWith(".last-committed.json")&&Text.includes('"CompletionStatus":"completed"'))||(Point==="committed-journal"&&Path.endsWith(".save.journal.json")&&JSON.parse(Text).Status==="committed"))){Failed=true;throw Error("original transaction failure at "+Point);}
    return W(Path,Text);
   };
   await P.send_message("原始事务问题",null);for(let I=0;I<450&&!P.Session.Messages.some((M:any)=>M.CompletionStatus==="completed");I++)await new Promise(R=>setTimeout(R,5));
   assert.equal(Failed,true);assert.equal(P.BackendSaves.pending,0);assert.equal(P.CompletedTurns.size,1);assert.equal(Posts,1);
   assert.ok(JSON.parse(F.Files.get(P.state_path())!).Sessions.some((S:any)=>S.Messages.some((M:any)=>M.Text==="原创事务完整回答")));
  }finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
 });
}

test("R04 slow checkpoint and terminal takeover cannot discard a newer delta or replay an old snapshot",async()=>
{
 let ReleaseHttp!:(V:any)=>void,Posts=0,ReleaseWrite!:()=>void,Writing!:()=>void,Held=false;
 const Started=new Promise<void>(R=>Writing=R),F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:(Posts++,await new Promise(R=>ReleaseHttp=R))),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");await P.send_message("流式原证明",null);
  const O=P.State.Sync.Operations[0],Item="synthetic-stream",W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(!Held&&Path.endsWith(".save.stage.json")&&Text.includes('"Text":"first"')){Held=true;Writing();await new Promise<void>(R=>ReleaseWrite=R);}return W(Path,Text);};
  P.handle_message({method:"item/agentMessage/delta",params:{threadId:O.ThreadId,turnId:O.TurnId,itemId:Item,delta:"first"}});const Flush=P.Checkpoints.flush();await Started;
  P.handle_message({method:"item/agentMessage/delta",params:{threadId:O.ThreadId,turnId:O.TurnId,itemId:Item,delta:" second"}});P.Session.Messages.push({Id:"unrelated-new",Role:"user",Text:"最新本地消息"});ReleaseWrite();await Flush;
  assert.equal(P.Session.Messages.find((M:any)=>M.Id===Item).Text,"first second");assert.ok(JSON.parse(F.Files.get(P.state_path())!).Sessions[0].Messages.some((M:any)=>M.Text==="first second"));
  ReleaseHttp({status:200,json:{id:"terminal-receipt",choices:[{finish_reason:"stop",message:{content:"最终完整原说明"}}]}});for(let I=0;I<150&&P.CompletedTurns.size!==1;I++)await new Promise(R=>setTimeout(R,5));
  await P.Checkpoints.flush();assert.equal(P.CompletedTurns.size,1);assert.equal(Posts,1);assert.ok(P.Session.Messages.some((M:any)=>M.Id==="unrelated-new"));assert.ok(JSON.parse(F.Files.get(P.state_path())!).Sessions[0].Messages.some((M:any)=>M.Text==="最终完整原说明"));
 }finally{ReleaseWrite?.();P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("mobile API saves the answer after reasoning when SSE events share one cursor", async () =>
{
	let Posts = 0;
	const Text = "正文：$2+2=4$。", Frame = (Delta: object, Finish: string | null = null) => `id: turn-cursor\ndata: ${JSON.stringify({ id: "fixture-reply", choices: [{ index: 0, delta: Delta, finish_reason: Finish }] })}\n\n`;
	const Fetch: typeof fetch = async () =>
	{
		Posts++;
		return new Response(Frame({ reasoning_content: "fixture reasoning" }) + Frame({ content: Text }) + Frame({}, "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
	};
	const F = await mobile_fixture(async () => { throw Error("Unexpected native fallback"); }, { Fetch }), P = F.Instance;
	try
	{
		await F.activate_backend({ Kind: "api", Provider: "compatible", Base: "https://fixture.invalid/v1", Model: "fixture" }, "fixture-stream-key", []);
		assert.equal(await P.send_message("计算 2+2", null), true);
		for(let I = 0; I < 200 && (P.Busy || P.BackendSaveBlocked); I++) { await new Promise(R => setTimeout(R, 5)); }
		assert.equal(Posts, 1);
		assert.equal(P.Busy, false);
		assert.equal(P.Session.Messages.at(-1).Text, Text);
		assert.equal(P.Session.Messages.at(-1).BackendResult.Status, "completed");
		const Saved = JSON.parse(F.Files.get(P.state_path())!);
		assert.equal(Saved.Sessions.find((S: any) => S.Id === P.Session.Id).Messages.at(-1).Text, Text);
	}
	finally { P.onunload(); await P.SaveQueue?.catch(() => {}); }
});

test("R01 R03 actual host SSE signed history continuation persists terminal retry with exactly two inference requests",async()=>
{
 const Requests:any[]=[],Signature="original-opaque-数学==",Enc=new TextEncoder();let Failed=false;
 const Frame=(V:unknown)=>`data: ${typeof V==="string"?V:JSON.stringify(V)}\n\n`;
 const Stream=(Values:unknown[])=>new Response(new ReadableStream({start(C){const B=Enc.encode(Values.map(Frame).join(""));for(let I=0;I<B.length;I+=3)C.enqueue(B.slice(I,I+3));C.close();}}),{headers:{"content-type":"text/event-stream","x-request-id":"original-http-receipt"}});
 const Fetch:typeof fetch=async(_Url,Init)=>
 {
  Requests.push(JSON.parse(String(Init?.body)));
  if(Requests.length===1)return Stream([
   {id:"first-signed",choices:[{index:0,delta:{tool_calls:[{index:0,id:"original-call",type:"function",function:{name:"obsidian_history_read",arguments:JSON.stringify({command:"read",message_id:"original-lemma",field:"text",offset:0,length:2000})}}]},finish_reason:null}]},
   {choices:[{index:0,delta:{tool_calls:[{index:0,extra_content:{google:{thought_signature:Signature}}}]},finish_reason:"tool_calls"}]},"[DONE]"
  ]);
  assert.equal(Requests[1].messages.at(-2).tool_calls[0].extra_content.google.thought_signature,Signature);assert.match(Requests[1].messages.at(-1).content,/原有证明条件/);
  return Stream([{id:"second-signed",choices:[{index:0,delta:{content:"完整的新说明：沿用原有证明条件得到 $x=x$."},finish_reason:"stop"}]},{choices:[],usage:{prompt_tokens:31,completion_tokens:19}},"[DONE]"]);
 };
 const F=await mobile_fixture(async()=>{throw Error("No native fallback or directory query");},{Fetch}),P=F.Instance;
 try
 {
  await F.activate_backend({Kind:"api",Provider:"google",Model:"gemini-2.5-flash",HistoryTools:true},"fixture-only",[{Id:"gemini-2.5-flash",Vision:true}]);
  P.Session.Messages.push({Id:"original-lemma",Role:"assistant",Text:"原有证明条件：x 是实数，故 x=x。",CompletionStatus:"completed"});const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(!Failed&&Path.endsWith(".save.stage.json")&&Text.includes('"ResponseId":"second-signed"')){Failed=true;throw Error("final signed result first staging failed");}return W(Path,Text);};
  await P.send_message("补读原引理然后整合说明",null);for(let I=0;I<500&&P.CompletedTurns.size!==1;I++)await new Promise(R=>setTimeout(R,5));
  assert.equal(Failed,true);assert.equal(Requests.length,2);assert.equal(P.CompletedTurns.size,1);assert.equal(P.BackendSaves.pending,0);assert.ok(P.Session.Messages.some((M:any)=>M.BackendResult?.Metadata.Usage?.some((U:any)=>U.OutputTokens===19)));assert.ok(!JSON.stringify([...F.Files.values()]).includes(Signature));
 }finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R05 actual compiled host complete export hydrates saved Input Request and missing Result without operation_status",async()=>
{
 const {operation_evidence_fixture}=await import("./fixtures/r05-operation-evidence"),R=await operation_evidence_fixture();
 const F=await mobile_fixture(async Q=>{const U=new URL(Q.url),V=await R.Http(U.pathname+U.search,Q.method,Q.body?JSON.parse(Q.body):undefined);return{status:200,json:V};},{Vault:"Original"}),P=F.Instance;
 try
 {
  const S=await R.load();P.State={...S,Settings:{...P.State.Settings,...S.Settings}};P.Remote.Url="https://fixture.invalid";P.Remote.Token="fixture-in-memory";await P.ensure_connection();
  assert.equal(P.State.Sync.Operations[0].Evidence.ResultBlob,R.ResultBlob);assert.equal(R.counts().ResultReads,0);
  const Full=JSON.parse(await P.export_conversations());assert.deepEqual(Full.Sync.Operations[0].Result,R.Result);assert.equal(Full.Sync.Operations[0].Evidence,undefined);assert.ok(R.counts().ResultReads>0);assert.equal(R.counts().StatusReads,0);assert.equal(R.counts().InferencePosts,0);assert.equal(R.counts().InferenceCalls,0);
  assert.deepEqual(P.State.Sync.Operations[0].Input,R.Operation.Input);assert.deepEqual(P.State.Sync.Operations[0].Request,R.Operation.Request);
 }finally{P.onunload();await P.SaveQueue?.catch(()=>{});await R.close();}
});

test("R05 failed actual complete export persists missing field locators and retries only downloads",async()=>
{
 const {operation_evidence_fixture}=await import("./fixtures/r05-operation-evidence"),R=await operation_evidence_fixture();
 const F=await mobile_fixture(async Q=>{const U=new URL(Q.url),V=await R.Http(U.pathname+U.search,Q.method,Q.body?JSON.parse(Q.body):undefined);return{status:200,json:V};},{Vault:"Original"}),P=F.Instance;
 try
 {
  const S=await R.load();P.State={...S,Settings:{...P.State.Settings,...S.Settings}};P.Remote.Url="https://fixture.invalid";P.Remote.Token="fixture-in-memory";await P.ensure_connection();R.fail_result(true);
  await assert.rejects(P.export_conversations(),/Result/);assert.equal(P.State.Sync.Operations[0].Evidence.ResultBlob,R.ResultBlob);assert.equal(JSON.parse(F.Files.get(P.state_path())!).Sync.Operations[0].Evidence.ResultBlob,R.ResultBlob);
  R.fail_result(false);const Full=JSON.parse(await P.export_conversations());assert.deepEqual(Full.Sync.Operations[0].Result,R.Result);assert.equal(R.counts().InferencePosts,0);assert.equal(R.counts().StatusReads,0);
 }finally{R.fail_result(false);P.onunload();await P.SaveQueue?.catch(()=>{});await R.close();}
});

test("R02 compiled host preserves quote PDF draft across image text unknown and manual-confirmed model switching",async()=>
{
	 const Posts:any[]=[],Catalog:import("../src/backend-profile").ApiCatalogModel[]=[{Id:"image",Vision:true,Protocol:"chat"},{Id:"text",Vision:false,Protocol:"chat"},{Id:"unknown"}];
 const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[]}}:(Posts.push(JSON.parse(Q.body)),{status:200,json:{choices:[{finish_reason:"stop",message:{content:"原创图文解释"}}]}})),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"image",Vision:false},"fixture-only",Catalog);
  P.Session.Messages.push({Id:"proof-quote",Role:"assistant",Text:"原引理说明",CompletionStatus:"completed"});P.AnswerQuote=answer_quote(P.Session.Id,"proof-quote","原引理","原引理说明","completed");const Quote=structuredClone(P.AnswerQuote);
  const Data="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64"),Image=await P.PdfImages.put(Data);
  const Context:any={Path:"original.pdf",Mode:"阅读",Kind:"选区",Text:"PDF条件",SelectedText:"PDF条件",Mapping:"PDF文本层",Heading:"条件",CapturedAt:"original",LineStart:null,LineEnd:null,Truncated:false,Version:"a".repeat(64),PdfTarget:{Kind:"text",Page:1,Values:[0,0,0,5]},Pdf:{schemaVersion:1,ReadOnly:true,PageCount:1,Pages:[{Number:1,Image,TextLayer:true}]}};P.Capture.Snapshot=Context;
  await P.update_run_settings("text","",false);assert.equal(P.Backend.Vision,false);assert.equal(P.Connection.Capabilities.Images,false);assert.deepEqual(P.AnswerQuote,Quote);assert.equal(P.Capture.Snapshot,Context);
  assert.equal(await P.send_chat("保留图文材料",Context,P.AnswerQuote),false);assert.equal(Posts.length,0);assert.equal(Context.Pdf.Pages.length,1);
  await P.update_run_settings("unknown","",false);assert.equal(P.Connection.Capabilities.Images,"unknown");assert.equal(P.Backend.Vision,false);assert.equal(await P.send_chat("未确认不能偷发图像",Context,P.AnswerQuote),false);assert.equal(Context.Pdf.Pages.length,1);
  const {select_api_model}=await import("../src/backend-profile"),Manual=select_api_model(P.Backend,"unknown",Catalog,"",{Vision:true});await P.start_backend(Manual.Profile,"",Catalog);
  assert.equal(P.Connection.Capabilities.Images,true);assert.deepEqual(P.AnswerQuote,Quote);assert.equal(await P.send_chat("确认后解释图中条件",Context,P.AnswerQuote),true);for(let I=0;I<150&&P.Busy;I++)await new Promise(R=>setTimeout(R,5));await P.BackendSaves.retry();
  assert.equal(Posts.length,1);assert.equal(Posts[0].model,"unknown");assert.equal(Posts[0].messages.at(-1).content.filter((V:any)=>V.type==="image_url").length,1);assert.deepEqual(JSON.parse(JSON.stringify(P.Session.Messages.findLast((M:any)=>M.Role==="user").Context)),JSON.parse(JSON.stringify(Context)));
  const Sent=P.Session.Messages.findLast((M:any)=>M.Role==="user");const {parse_pdf_anchor}=await import("../src/pdf/target");assert.ok(Sent.Sources.some((S:any)=>parse_pdf_anchor(S.Anchor)?.Kind==="text"));assert.equal(Sent.Sources.filter((S:any)=>S.Kind==="pdf").length,2);
 }finally{P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R01 connection switch queued during terminal staging preserves the newly durable answer",async()=>
{
 let Release!:()=>void,Reached!:()=>void,Held=false;const Started=new Promise<void>(R=>Reached=R),F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:{status:200,json:{choices:[{finish_reason:"stop",message:{content:"已可靠保存的新终态正文"}}]}}),P=F.Instance;
 try
 {
  const A={Kind:"api",Provider:"compatible",Base:"https://one.invalid/v1",Model:"original"},B={...A,Base:"https://two.invalid/v1"};await P.start_backend(A,"fixture-a");const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(!Held&&Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"')){Held=true;Reached();await new Promise<void>(R=>Release=R);}return W(Path,Text);};
  await P.send_message("切换保存不能丢回答",null);await Started;const Switch=P.start_backend(B,"fixture-b");for(let I=0;I<100&&P.Writes.pending<2;I++)await new Promise(R=>setTimeout(R,2));Release();await Switch;await P.BackendSaves.retry();await P.start_backend(A,"");
  assert.ok(P.Session.Messages.some((M:any)=>M.Text==="已可靠保存的新终态正文"));assert.ok(JSON.parse(F.Files.get(P.state_path())!).Sessions.some((S:any)=>S.Messages.some((M:any)=>M.Text==="已可靠保存的新终态正文")));
 }finally{Release?.();P.onunload();await P.SaveQueue?.catch(()=>{});}
});

test("R01 returning to a session with received unsaved evidence never restores fake generating state",async()=>
{
 let Fail=true;const F=await mobile_fixture(async Q=>Q.method==="GET"?{status:200,json:{data:[{id:"original"}]}}:{status:200,json:{choices:[{finish_reason:"stop",message:{content:"已经收到但存储失败的答案"}}]}}),P=F.Instance;
 try
 {
  await P.start_backend({Kind:"api",Provider:"compatible",Base:"https://fixture.invalid/v1",Model:"original"},"fixture-key");const W=P.app.vault.adapter.write;
  P.app.vault.adapter.write=async(Path:string,Text:string)=>{if(Fail&&Path.endsWith(".save.stage.json")&&Text.includes('"CompletionStatus":"completed"'))throw Error("original pending state failure");return W(Path,Text);};
  await P.send_message("不能误报生成中",null);for(let I=0;I<100&&!P.BackendSaves.pending;I++)await new Promise(R=>setTimeout(R,5));const Id=P.Session.Id;await P.choose_session();await P.choose_session(Id);
  assert.equal(P.Busy,false);assert.equal(P.Runtime.Stage,"idle");assert.match(P.PendingBackendSaves[0].Text,/已经收到/);assert.doesNotMatch(P.Activity,/运行.*回合/);
 }finally{Fail=false;await P.retry_backend_saves();P.onunload();await P.SaveQueue?.catch(()=>{});}
});
