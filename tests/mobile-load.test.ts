import { test } from "node:test";
import { answer_quote } from "../src/quote";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

function reading_call(Name:string,Args:unknown,Id="read1")
{
	return {status:200,json:{id:"request-"+Id,choices:[{finish_reason:"tool_calls",message:{content:null,
		tool_calls:[{type:"function",id:Id,function:{name:Name,arguments:JSON.stringify(Args)}}]}}]}};
}

test("mobile source permission starts off, persists only for an approved API model and resets on provider/model changes",async()=>{
	const F=await mobile_fixture(async()=>({status:200,json:{data:[{id:"book-model"}]}}));
	const P=F.Instance;
	const Row=(Name:string)=>F.Settings.find(S=>S.Name===Name);
	try
	{
		F.Tabs[0].display();
		Row("API 直连").Controls[0].Change("opencode");
		const Allow=Row("允许按需补读当前文件").Controls[0],Manual=Row("API 模型 ID").Controls[0];
		assert.equal(Allow.Value,false);
		Manual.Change("book-model");Allow.Change(true);
		Row("直连 API Key").Controls[0].inputEl.value="test-only-fake-key";
		const Setup=F.Settings.find(S=>S.Controls.some((C:any)=>C.Text==="启用 API 直连"));
		await Setup.Controls[0].Click();
		assert.equal(P.Backend.SourceTools,true,Setup.Desc);
		assert.equal(P.Connection.Capabilities.SourceRead,true);
		assert.match(P.ConnectionState.Tools,/补读本轮文件/);
		assert.doesNotMatch(JSON.stringify([...F.Local.values()]),/test-only-fake-key/);
		Manual.Change("second-model");assert.equal(Allow.Value,false);
		Allow.Change(true);
		Row("API 直连").Controls[0].Change("google");assert.equal(Allow.Value,false);
	}
	finally { P.onunload(); }
});

test("mobile opt-in uses the active PDF after a durable binding and sends page images without persisting tool payloads",async()=>{
	const Calls:any[]=[], Reads:number[]=[], Model="vision-tool";
	const JPEG="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
	const F=await mobile_fixture(async R=>{
		const B=JSON.parse(R.body);Calls.push(B);
		if(Calls.length===1) { return reading_call("obsidian_pdf_read",{action:"focus"}); }
		if(Calls.length===2) { return reading_call("obsidian_pdf_read",{action:"images",pages:[4,17]},"read2"); }
		return {status:200,json:{id:"answer",choices:[{finish_reason:"stop",message:{content:"由定义 1.3（PDF 第 4 页）得到定理 3.4（PDF 第 17 页）。"}}]}};
	}),P=F.Instance;
	try
	{
		const {position_snapshot}=await import("../src/reading-position");
		await F.activate_backend({Kind:"api",Provider:"google",Model,HistoryTools:false,SourceTools:true,Stream:"buffered"},
			"test-file-credential",[{Id:Model,Vision:true,Protocol:"chat"}]);
		assert.equal(P.Connection.Capabilities.SourceRead,true);
		assert.equal(P.Connection.Capabilities.HistoryRead,false);
		let valid=true;
		P.Capture.Pdf.open_lookup=async (path:string)=>{
			const Saved=JSON.parse(F.Files.get(P.state_path())!);
			valid=path==="练习.pdf"&&Saved.Sync.Operations.some((O:any)=>O.TurnId&&O.Status==="running"&&O.Attempted);
			return {Version:"d".repeat(64),Pages:50,check(){},
				async text(){return "";},async image(n:number){Reads.push(n);return JPEG;},
				async focus(n:number,Rotation:number,Area:any){Reads.push(n);return {Url:JPEG,Region:{...Area,PageHeight:800,PageWidth:600,Rotation,Scale:2}};}};
		};
		const At=position_snapshot("练习.pdf","阅读",{Page:45,View:{Left:0,Top:0,Right:1,Bottom:1,Rotation:0,Point:{X:.7,Y:.4}}});
		assert.equal(await P.send_message("这一行怎么来的？",At),true);
		await wait_until(()=>!P.Busy&&!P.BackendSaveBlocked,"reading tool did not settle");await P.SaveQueue;
		assert.equal(valid,true);assert.deepEqual(Reads,[45,4,17]);assert.equal(Calls.length,3);
		assert.equal(Calls[0].tools.length,1);assert.equal(Calls[0].tools[0].function.name,"obsidian_pdf_read");
		assert.doesNotMatch(JSON.stringify(Calls[0]),/data:image|obsidian_cli_read/);
		assert.equal(Calls[1].messages.at(-2).role,"tool");assert.equal(Calls[1].messages.at(-1).content[1].image_url.url,JPEG);
		assert.equal(Calls[2].messages.at(-1).content.filter((C:any)=>C.type==="image_url").length,2);
		const U=P.Session.Messages.find((M:any)=>M.Role==="user");
		assert.equal(U.Reading.Via,"api");
		assert.deepEqual(Array.from(U.Sources,(R:any)=>[R.Page,R.Host]),[[45,"client-snapshot"],[4,"client-snapshot"],[17,"client-snapshot"]]);
		assert.equal(U.Reading.Entries.length,3);
		assert.equal(P.Session.Messages.at(-1).CompletionStatus,"completed");
		assert.doesNotMatch(JSON.stringify([...F.Files.values(),...F.Local.values()]),/test-file-credential|data:image/);
		const {math_navigation}=await import("../src/interactive/math-navigation");
		assert.equal(math_navigation(P.Session.Messages.at(-1).Text,U,U.Sources).Edges.length,1);
	}
	finally { P.onunload(); }
});

test("mobile file access is independent of history, constrained to the frozen Markdown note and disabled when no source is attached",async()=>{
	const Calls:any[]=[], Model="note-tool";
	const F=await mobile_fixture(async R=>{
		Calls.push(JSON.parse(R.body));
		if(Calls.length===1) { return reading_call("obsidian_note_read",{action:"read",length:60}); }
		return {status:200,json:{id:"a",choices:[{finish_reason:"stop",message:{content:"由定义 1.1 得到定理 2.3。"}}]}};
	}),P=F.Instance;
	try
	{
		const {position_snapshot}=await import("../src/reading-position");
		await F.activate_backend({Kind:"api",Provider:"deepseek",Model,SourceTools:true,HistoryTools:false,Stream:"buffered"},
			"test-note-credential",[{Id:Model,Vision:false,Protocol:"chat"}]);
		const File={path:"例子.md",extension:"md",stat:{size:200,mtime:1}};
		P.app.vault.getFileByPath=(p:string)=>p===File.path?File:null;
		P.app.vault.cachedRead=async()=>"## 定义 1.1\nORIGINAL_TEXT\n\n## 定理 2.3\n结论。\n"+"x".repeat(120);
		const At=position_snapshot(File.path,"阅读",{Line:1});
		assert.equal(await P.send_message("解释",At),true);
		await wait_until(()=>!P.Busy&&!P.BackendSaveBlocked,"Markdown did not settle");await P.SaveQueue;
		assert.equal(Calls.length,2);
		assert.equal(Calls[0].tools[0].function.name,"obsidian_note_read");
		assert.doesNotMatch(JSON.stringify(Calls[0]),/ORIGINAL_TEXT/);
		assert.match(Calls[1].messages.at(-1).content,/ORIGINAL_TEXT/);
		const U=P.Session.Messages.find((M:any)=>M.Role==="user");
		assert.equal(U.Sources[0].Path,File.path);
		const {math_navigation}=await import("../src/interactive/math-navigation");
		assert.equal(math_navigation(P.Session.Messages.at(-1).Text,U,U.Sources).Edges.length,1);
		assert.doesNotMatch(JSON.stringify(P.State),/ORIGINAL_TEXT/);
		assert.equal(await P.send_message("独立问题",null),true);
		await wait_until(()=>!P.Busy&&!P.BackendSaveBlocked,"independent question did not settle");
		assert.equal(Calls.at(-1).tools,undefined);
	}
	finally { P.onunload(); }
});

test("the compiled plugin keeps AI proof questions and the textbook index but registers no local proof tools", async () =>
{
	const {Instance:P} = await mobile_fixture();
	try
	{
		assert.equal(P.commands.get("check-proof"), "检查选区证明");
		assert.ok(P.commands.has("explain-selection") && P.commands.has("textbook-index"));
		assert.ok(!P.commands.has("check-proof-steps") && !P.commands.has("check-step"));
		assert.equal(P.open_proof, undefined);
		assert.equal(P.open_check, undefined);
	}
	finally { P.onunload(); }
});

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
			assert.doesNotMatch(System,/核验推导|本地逐步核验|实标量核验|每一使用该定理的边附 checks/);
			assert.match(System,/定理应用与证明检查/);
			assert.ok(System.indexOf("Original custom wording.") < System.indexOf("本轮由 Obsidian 侧栏的快照模式发出"));
		}
		assert.equal(Requests.length, Tails.length);
	}
	finally { P.onunload(); }
});

test("message tombstones survive late stream frames and restart without deleting the same ID in another branch", async () =>
{
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	let SessionId = "";
	try
	{
		await P.ensure_connection(); SessionId = P.Session.Id; P.Session.ThreadId = "original-deleted-thread";
		const Source = { Id: "kept-question", Role: "user", Text: "original question", Prompt: "original $x$", TurnId: "original-deleted-turn" }, Reply = { Id: "deleted-answer", Role: "assistant", Text: "old proof", TurnId: "original-deleted-turn" };
		P.Session.Messages.push(Source, Reply); P.State.Sessions.push({ Id: "independent-branch", Title: "branch", ParentId: SessionId, ThreadId: null, Messages: [structuredClone(Reply)] });
		P.State.DeletedMessages = [{ SessionId, MessageId: Reply.Id }]; P.Session.Messages.pop();
		assert.deepEqual([...P.Session.Messages.map((M: any) => M.Id)], [Source.Id]);
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-deleted-thread", itemId: Reply.Id, turnId: Source.TurnId, delta: "late" } });
		P.handle_message({method:"item/completed",params:{threadId:"original-deleted-thread",turnId:Source.TurnId,item:{id:Reply.Id,type:"agentMessage",text:"late"}}});
		assert.equal(P.Session.Messages.some((M: any) => M.Id === Reply.Id), false); assert.equal(P.State.Sessions.find((S: any) => S.Id === "independent-branch").Messages[0].Text, "old proof");
		await P.persist();
	}
	finally { P.onunload(); }
	const R = await desktop_fixture(codex_peer(), { Files: F.Files, Local: F.Local });
	try { assert.equal(R.Instance.State.Sessions.find((S: any) => S.Id === SessionId).Messages.some((M: any) => M.Id === "deleted-answer"), false); assert.equal(R.Instance.State.Sessions.find((S: any) => S.Id === "independent-branch").Messages.length, 1); }
	finally { R.Instance.onunload(); }
});


const Databases = new WeakMap<Map<string, string>, IDBFactory>();

async function wait_for_edit(Instance: any): Promise<void>
{
	for(let Index = 0; Index < 400 && !Instance.Edits.Store.Data.Writes.length; Index++) { await new Promise(Resolve => setTimeout(Resolve, 5)); }
}

async function mobile_fixture(Http?: (Params: any) => Promise<any>, Saved?: { Files?: Map<string, string>; Local?: Map<string, string>; Secrets?: Map<string, string>; Clone?: typeof structuredClone; Fetch?: typeof fetch; Vault?: string; Cache?: ReturnType<typeof runtime_cache> }, Desktop?: { spawn(Cli: string, Args: string[], Options: any): unknown })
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
		commands = new Map<string, string>();
		manifest = { id: "codex-sidebar", dir: ".obsidian/plugins/codex-sidebar" };
		app = {
			...(Saved?.Secrets ? { secretStorage: { getSecret: (Name: string) => Saved.Secrets!.get(Name) ?? null } } : {}),
			vault: {
				on: (Name: string, Handler: (...Args:any[]) => void) => { const Key="vault:"+Name; WorkspaceEvents.set(Key,[...WorkspaceEvents.get(Key) ?? [],Handler]); },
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
		} addCommand(Command: { id: string; name: string })
		{
			this.commands.set(Command.id, Command.name);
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
		module: Export, exports: Export.exports, crypto: { subtle: webcrypto.subtle, randomUUID }, indexedDB: Databases.get(Local), DOMException, structuredClone: Saved?.Clone ?? structuredClone, URL, Error, AbortController, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, setInterval: Saved?.Cache?.interval ?? setInterval, clearInterval: Saved?.Cache?.clear ?? clearInterval,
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
				if(Name === "node:fs") { return { ...Saved?.Cache?.fs, existsSync: () => true, readFileSync: () => "---\nversion: 0.3.0\n---" }; }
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

// Exercise the same compiled chat, edit and recovery paths with a desktop stdio peer.
// API tests below use the independent mobile fixture (no Node modules).
async function desktop_fixture(Respond: (Request: any) => Promise<any>, Saved?: Parameters<typeof mobile_fixture>[1])
{
	return mobile_fixture(undefined, Saved, { spawn(_Cli, _Args, Options)
	{
		assert.equal(Options.windowsHide,true);
		Saved?.Cache?.launched.push(_Cli.replace(/\\/g,"/"));
		const stdout = new EventEmitter();
		const stdin = Object.assign(new EventEmitter(), { end() {}, write(Text:string)
		{
			const Call = JSON.parse(Text);
			if(Call.id !== undefined)
			{
				const emit = (Payload:unknown) => stdout.emit("data", Buffer.from(JSON.stringify(Payload)+"\n"));
				void Respond({body:Text}).then(R => emit({id:Call.id,result:R.json}),E => emit({id:Call.id,error:{code:-1,message:String(E)}}));
			}
			return true;
		} });
		return Object.assign(new EventEmitter(), {stdout,stdin,stderr:new EventEmitter(),kill() {}});
	} });
}
function codex_peer(Before?: (Params: any) => Promise<void>)
{
	let Threads = 0, Turns = 0;
	return async (Params: any) =>
	{
		await Before?.(Params);
		const Body=JSON.parse(Params.body);
		let Value:any={};
		if(Body.method==="account/read")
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
	const P = F.Instance, SetupSession = P.Session.Id;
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
		assert.equal(Input.inputEl.value, ""); assert.equal(P.Backend.Kind,"api"); assert.equal(P.State.Settings.Completion, false);
		assert.equal(F.Settings.find(S => S.Name === "上游模型").Controls[0].Value, "deepseek-v4-pro");
		assert.equal(F.Settings.find(S => S.Name === "API 模型 ID").Controls[0].Value, "deepseek-v4-pro");
		Id = P.Session.Id; assert.notEqual(Id, SetupSession); assert.equal(Requests.length, 0);
		assert.deepEqual(Array.from(P.Models[0].supportedReasoningEfforts, (X: any) => X.reasoningEffort), ["none", "high", "max"]);
		await P.update_run_settings("deepseek-v4-pro", "max", false);
		assert.equal(await P.send_chat("修正这段", Source, null, { Mode: "edit", Scope: "captured" }), true);
		await wait_for_edit(P);
		assert.equal(Requests.length, 1); assert.equal(Writes, 0); assert.equal(P.Session.Messages.at(-1).CompletionStatus, "completed");
		await P.Edits.confirm(P.Edits.Store.Data.Writes[0].Id);
		assert.equal(Writes, 1); assert.equal(Current, Before.replace(Old, New));
		await P.start_backend({ Kind: "api", Provider: "google", Model: "fixture" }, "another-fixture-key");
		assert.notEqual(P.Session.Id, Id); assert.equal(P.Session.Messages.length, 0); assert.equal(Requests.length, 1);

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
		await P.start_backend({Kind:"api", Provider:"google", Model:"fixture"}, "other-fixture-key", []);
		assert.equal(P.Backend.Provider,"google"); assert.equal(Requests,1);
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

test("revealing a restored sidebar after layout-ready recovers its bound reader even without a file-open",async()=>{
	const F=await mobile_fixture(),P=F.Instance,W=P.app.workspace;
	try
	{
		const Previous=source_view(F,"讲义.md","原文");
		F.emit("file-open");await P.NoteSessions.flush();await P.bind_note_session();
		const Id=P.Session.Id,Before=JSON.stringify(P.NoteSessions.Data);
		P.configure_note_sessions();assert.equal(P.NoteSessions.Path,null);
		const Side={view:{getViewType:()=>"codex-sidebar-view"}};
		W.activeLeaf=null;W.getActiveFile=()=>Previous.file;W.getMostRecentLeaf=()=>({view:Previous});
		W.getLeavesOfType=(K:string)=>K==="codex-sidebar-view"?[Side]:[];
		W.revealLeaf=async(L:unknown)=>{W.activeLeaf=L;};
		await P.open_sidebar(false);
		assert.equal(P.NoteSessions.Path,"讲义.md");assert.equal(P.Session.Id,Id);
		assert.equal(P.NoteSessions.Pending,null);assert.equal(JSON.stringify(P.NoteSessions.Data),Before);
	}
	finally { P.onunload(); }
});

test("sidebar focus after closing a temporary document returns to the bound reader, never while that tab remains open",async()=>{
	const F=await mobile_fixture(),P=F.Instance,W=P.app.workspace;
	try
	{
		const File={path:"课本.pdf",extension:"pdf"}, PDF={getViewType:()=>"pdf",file:File,containerEl:{isConnected:true}};
		const Reader={view:PDF};
		W.activeLeaf=Reader; W.getActiveFile=()=>File; W.getActiveViewOfType=()=>null;
		F.emit("file-open");await P.NoteSessions.flush();await P.bind_note_session();
		const Active=P.Session.Id, Links=JSON.stringify(P.NoteSessions.Data.Links);
		const Draft=source_view(F,"临时.md","临时");
		F.emit("file-open");await P.NoteSessions.flush();const Temp=P.Session.Id;
		assert.notEqual(Temp,Active);
		const Leaves=W.getLeavesOfType.bind(W);
		W.activeLeaf={view:{getViewType:()=>"codex-sidebar-view"}};
		W.getMostRecentLeaf=()=>Reader;W.getActiveFile=()=>File;
		W.getLeavesOfType=(Kind:string)=>Kind==="markdown"?[{view:Draft}]:Leaves(Kind);
		F.emit("active-leaf-change");await P.NoteSessions.flush();assert.equal(P.Session.Id,Temp);
		W.getLeavesOfType=Leaves;Draft.containerEl.isConnected=false;
		F.emit("layout-change");await P.NoteSessions.flush();
		assert.equal(P.Session.Id,Active);assert.equal(P.NoteSessions.Path,File.path);
		assert.equal(JSON.stringify(P.NoteSessions.Data.Links),Links);
	}
	finally { P.onunload(); }
});

test("native note event handlers in the mobile-safe bundle switch locally without RPC, keep source/history/settings, and defer drafts and turns", async () =>
{
	const F = await mobile_fixture(), P = F.Instance;
	try
	{
		const Old = P.State.ActiveId; source_view(F, "A.md", "# A\n\n$x=1$."); F.emit("file-open");
		assert.equal(P.NoteSessions.Data.Enabled, true); assert.equal(P.NoteSessions.Path, "A.md");
		Object.assign(P.State.Settings, { Model: "saved-model", Effort: "xhigh", Fast: true }); const Settings = JSON.stringify(P.State.Settings);
		await P.NoteSessions.flush(); const A = P.Session.Id; assert.notEqual(A, Old); assert.ok(P.State.Sessions.some((Value: any) => Value.Id === Old)); assert.equal(P.Capture.Snapshot, null);
		assert.equal(P.State.ActiveId,Old); assert.equal(P.NoteSessions.Data.Links.length,0);
		await P.bind_note_session();
		const APosition = P.default_position();
		assert.equal(APosition.Path, "A.md"); assert.equal(APosition.Mapping, "仅位置");
		P.Session.Messages.push({ Id: "original", Role: "user", Text: "original question", Context: APosition });
		P.Busy = true; source_view(F, "B.md", "# B\n\n$x=2$."); F.emit("active-leaf-change"); F.emit("file-open"); await P.NoteSessions.flush();
		assert.equal(P.State.ActiveId, A); assert.equal(P.Session.Messages[0].Context.Path, "A.md"); assert.equal(P.Capture.Snapshot, null);
		P.Busy = false; await P.NoteSessions.flush(); const B = P.Session.Id; assert.notEqual(A, B); assert.equal(P.default_position().Path, "B.md");
		assert.equal(P.State.Sessions.find((Value: any) => Value.Id === A).Messages[0].Context.Path, "A.md");
		const Sidebar = F.Views.get("codex-sidebar-view")!({}); Sidebar.Input = { value: "中文草稿" };
		P.app.workspace.getLeavesOfType = (Type: string) => Type === "codex-sidebar-view" ? [{ view: Sidebar }] : [];
		source_view(F, "A.md", "# A\n\n$x=1$."); F.emit("file-open"); await P.NoteSessions.flush(); assert.equal(P.Session.Id, B);
		Sidebar.Input.value = ""; await P.NoteSessions.flush(); assert.equal(P.State.ActiveId, A);
		P.app.workspace.activeLeaf = { view: { getViewType: () => "codex-sidebar-view" } }; F.emit("active-leaf-change"); assert.equal(P.State.ActiveId, A);
		assert.equal(JSON.stringify(P.State.Settings), Settings); assert.equal(P.State.Sessions.length, 2); assert.equal(F.browser_requests(), 0); assert.equal(P.NoteSessions.Error, "");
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
		await visit("A"); await P.bind_note_session(); const A = P.Session.Id;
		P.Session.Messages.push({ Id:"a", Role:"assistant", Text:"A 的原回答" });
		await visit("B"); await P.bind_note_session(); const B = P.Session.Id;
		const Before = P.Writes.Stats.coalesced;
		const Block = P.Writes.enqueue(() => Gate.Promise);
		for(const [Name, Id] of [["A", A], ["B", B], ["A", A]])
		{
			const Done = visit(Name);
			await wait_until(() => P.Session.Id === Id && !P.NoteSessions.Switching, "warm note ready without releasing disk");
			await Done; assert.equal(P.default_position().Path, Name + ".md");
		}
		assert.equal(P.Writes.Stats.coalesced - Before, 2);
		assert.equal(JSON.parse(F.Files.get(P.state_path())!).ActiveId, B);
		P.Session.Messages.push({ Id:"later", Role:"assistant", Text:"not part of the earlier checkpoint" });
		Gate.resolve(); await Block; await P.SaveQueue;
		const Durable = JSON.parse(F.Files.get(P.state_path())!);
		assert.equal(Durable.ActiveId, A); assert.equal(Durable.Sessions.find((s:any)=>s.Id===A).Messages[0].Text, "A 的原回答");
		assert.equal(Durable.Sessions.find((s:any)=>s.Id===A).Messages.length,1);
		const NewGate=deferred(), Hold=P.Writes.enqueue(()=>NewGate.Promise);
		const Cold=visit("C");
		try {
			await wait_until(()=>P.Session.Id!==A && !P.NoteSessions.Switching,"unbound note needs no disk write");
			assert.equal(P.State.ActiveId,A); assert.equal(P.State.Sessions.length,3);
		} finally { NewGate.resolve(); }
		await Hold; await Cold;
		assert.equal(JSON.parse(F.Files.get(P.state_path())!).ActiveId,A);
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
		await visit("A"); await P.bind_note_session(); const A = P.Session.Id; await visit("B"); await P.bind_note_session(); const B = P.Session.Id;
		await visit("C"); const seen:string[] = [], refresh = P.refresh.bind(P), load=P.ensure_session_history.bind(P);
		P.refresh=()=>{seen.push(P.Session.Id);refresh();};
		P.ensure_session_history=async(id:string)=>{if(id===A){Enter.resolve();await Release.Promise;if(Fails)throw Error("obsolete load failed");}return load(id);};
		const first=visit("A"); await Enter.Promise; void visit("B"); Release.resolve(); await first; await P.NoteSessions.flush();
		assert.equal(P.Session.Id,B);assert.ok(!seen.includes(A));assert.equal(P.default_position().Path,"B.md");
	}
	finally { Release.resolve(); P.onunload(); }
});

if(process.env.CODEX_NOTE_BENCH==="1") test("note switching benchmark on the selected compiled plugin",async()=>{
	const F=await desktop_fixture(codex_peer()), P=F.Instance;
	try
	{
		for(let I=1;I<356;I++)
		{
			P.State.Sessions.push({Id:"course-"+I,Title:"讲义 "+I,ThreadId:null,
				Messages:I>20?[]:[{Id:"q-"+I,Role:"user",Text:"说明条件的用途。"}]});
		}
		const MapData=P.NoteSessions.Data;
		MapData.Links=P.State.Sessions.slice(1,349).map((S:any)=>({Path:"known/"+S.Id+".md",SessionId:S.Id}));
		await P.persist();await P.SaveQueue;
		const Adapter=P.app.vault.adapter, Write=Adapter.write.bind(Adapter), Before=P.Writes.Stats.submitted;
		let Writes=0,Bytes=0;
		Adapter.write=async(Path:string,Text:string)=>{Writes++;Bytes+=Buffer.byteLength(Text);return Write(Path,Text);};
		const Ms:number[]=[];
		for(let I=0;I<100;I++)
		{
			const Start=performance.now(),Path="extra/"+I+".md";
			source_view(F,Path,"示例");F.emit("file-open");await P.NoteSessions.flush();
			assert.equal(P.NoteSessions.Path,Path);assert.equal(P.Session.Title,String(I));
			Ms.push(performance.now()-Start);
		}
		await P.SaveQueue;Ms.sort((a,b)=>a-b);
		console.log("NOTE_BENCH",JSON.stringify({visits:Ms.length,newSessions:P.State.Sessions.length-356,
			newBindings:P.NoteSessions.Data.Links.length-348,queued:P.Writes.Stats.submitted-Before,writes:Writes,
			adapterBytes:Bytes,medianMs:Ms[49],p95Ms:Ms[94]}));
	}
	finally { P.onunload();await P.SaveQueue; }
});

async function desktop_bundle(Bundle:string|undefined,Saved?:Parameters<typeof desktop_fixture>[1])
{
	const Previous=process.env.CODEX_SIDEBAR_TEST_BUNDLE;
	try
	{
		if(Bundle) { process.env.CODEX_SIDEBAR_TEST_BUNDLE=Bundle; } else { delete process.env.CODEX_SIDEBAR_TEST_BUNDLE; }
		return await desktop_fixture(codex_peer(),Saved);
	}
	finally { if(Previous) { process.env.CODEX_SIDEBAR_TEST_BUNDLE=Previous; } else { delete process.env.CODEX_SIDEBAR_TEST_BUNDLE; } }
}

function desktop_snapshot(F:Awaited<ReturnType<typeof desktop_fixture>>)
{
	return {Files:new Map(F.Files),Local:new Map(F.Local)};
}

for(const [Prior,Old] of [["3.3.0",process.env.CODEX_PDF_PREVIOUS_BUNDLE],["3.3.1",process.env.CODEX_PDF_CHAPTER_PREVIOUS_BUNDLE],
	["3.3.2",process.env.CODEX_READING_SPOT_PREVIOUS_BUNDLE],["3.4.0",process.env.CODEX_BOOK_PREVIOUS_BUNDLE],
	["3.5.0",process.env.CODEX_CONCEPT_PREVIOUS_BUNDLE],["3.6.0",process.env.CODEX_NETWORK_PREVIOUS_BUNDLE],
	["3.7.0",process.env.CODEX_VERIFIER_PREVIOUS_BUNDLE],["3.8.0",process.env.CODEX_PROOF_PREVIOUS_BUNDLE],
	["3.9.0",process.env.CODEX_390_PREVIOUS_BUNDLE]] as const)
if(Old) test("current release to "+Prior+" and back: preserve focus, directory, long PDF receipts and page references",async()=>{
	const New=process.env.CODEX_SIDEBAR_TEST_BUNDLE;
	const {position_snapshot}=await import("../src/reading-position");
	const Version="a".repeat(64),Path="原稿.pdf";
	const Pages=[...Array.from({length:25},(_,i)=>i+1),74];
	const Reading={schemaVersion:1,Mode:"local",PdfVersion:Version,Entries:[
		{Kind:"pdf-search",Outcome:"returned",Outline:true,More:false},
		{Kind:"pdf-search",Outcome:"miss",Empty:[10],More:true},
		...Pages.flatMap(Page=>[{Kind:"pdf-text",Outcome:"empty",Page},{Kind:"pdf-image",Outcome:"returned",Page}])]};
	const Sources=Pages.map(Page=>({Id:"page-"+Page,Kind:"pdf",Purpose:"read",Host:"desktop-read",Path,PathExact:true,
		Page,ImageKind:"page",Version,VersionKind:"pdf-bytes",Mapping:"PDF页图",Truncated:false,CapturedAt:"2026-01-01T00:00:00Z"}));
	const Region={X:0,Y:.62,Width:1,Height:.21,Scale:2,PageHeight:620,PageWidth:480,Rotation:90};
	const Context=position_snapshot(Path,"阅读",{Page:13,View:{Left:0,Top:.51,Right:1,Bottom:.93,Rotation:90,Point:{X:.5,Y:.725}}});
	const Messages=[{Id:"q",Role:"user",TurnId:"t",Text:"证明",Context,
		Reading:{...Reading,Entries:[...Reading.Entries,{Kind:"pdf-image",Outcome:"returned",Page:13,Partial:true,Column:"right",ObjectKind:"formula",Nearby:true},
			{Kind:"pdf-search",Locator:true,Index:true,Outcome:"returned"},{Kind:"pdf-image",Page:13,Partial:true,
				Outcome:"returned",Track:"current",Ref:"p13-focus"}]},
		Sources:[...Sources,{...Sources[12],Id:"p13-focus",ImageKind:"region",Region,Truncated:true}]},
		{Id:"a",Role:"assistant",TurnId:"t",Text:"见 PDF 第 1 页和 PDF 第 74 页。定理 3.4。\n~~~codex-ui\n"+
			JSON.stringify({schemaVersion:1,plots:[],symbols:[],math:{nodes:[{id:"m",label:"定理 3.4",page:1,aliases:["投影"],requires:["t≥0"]},{id:"n",label:"例 3.5",page:2}],
				edges:[{from:"m",to:"n",kind:"application",checks:[{condition:"t≥0",fact:"t=-1",status:"failed",by:"n"}]}]}})+"\n~~~",CompletionStatus:"completed"}];
	let Saved;
	for(const Bundle of [New,Old,New])
	{
		const F=await desktop_bundle(Bundle,Saved),P=F.Instance;
		try
		{
			if(!Saved) { P.Session.Messages=structuredClone(Messages); }
			await P.persist();
			assert.deepEqual(JSON.parse(await P.export_conversations()).Sessions[0].Messages,Messages);
		}
		finally { P.onunload();await P.SaveQueue; }
		Saved=desktop_snapshot(F);
	}
});

if(process.env.CODEX_NOTE_PREVIOUS_BUNDLE) test("3.2.2 to 3.3 and back: paged history, stored drafts, mapping and reads",async()=>{
	const Old=process.env.CODEX_NOTE_PREVIOUS_BUNDLE, New=process.env.CODEX_SIDEBAR_TEST_BUNDLE;
	const F=await desktop_bundle(Old), P=F.Instance;
	const Messages=Array.from({length:640},(_,i)=>({Role:i%2?"assistant":"user",Id:"item-"+i,Text:"示例 "+i+" $T^*$"}));
	try
	{
		assert.ok(!P.NoteSessions.Shelf);
		P.Session.Messages=structuredClone(Messages);
		source_view(F,"A.md","示例");F.emit("file-open");await P.NoteSessions.flush();
		const V=F.Views.get("codex-sidebar-view")!({}); V.Input={value:""}; V.sync_draft();
		V.Input.value="尚未发送的问题";assert.equal(V.save_draft(),true);await P.persist();
	}
	finally { P.onunload();await P.SaveQueue; }
	const G=await desktop_bundle(New,desktop_snapshot(F)), Q=G.Instance;
	let Id="";
	try
	{
		assert.equal(Q.State.Sessions.length,2);assert.equal(Q.NoteSessions.Data.Links.length,1);
		assert.deepEqual(JSON.parse(await Q.export_conversations()).Sessions[0].Messages,Messages);
		source_view(G,"A.md","示例");G.emit("file-open");await Q.NoteSessions.flush();
		const V=G.Views.get("codex-sidebar-view")!({}); V.Input={value:""}; V.refresh_quote=()=>{};V.sync_draft();
		assert.equal(V.Input.value,"尚未发送的问题");assert.equal(Q.Session.Id,P.State.ActiveId);
		source_view(G,"B.md","另一笔记");G.emit("file-open");await Q.NoteSessions.flush();Id=Q.Session.Id;
		assert.equal(Q.State.Sessions.length,2);
		assert.equal(await Q.send_chat("解释这一步",Q.default_position(),null),true,Q.Status);
		Q.handle_message({method:"turn/completed",params:{threadId:"fixture-thread",turn:{id:"fixture-turn",status:"completed"}}});
		await Q.SaveQueue;Q.NoteSessions.Shelf.pin(Id);await Q.persist();
	}
	finally { Q.onunload();await Q.SaveQueue; }
	const H=await desktop_bundle(Old,desktop_snapshot(G)), R=H.Instance;
	try
	{
		assert.equal(R.State.Sessions.length,3);assert.equal(R.NoteSessions.Data.Links.length,2);
		assert.deepEqual(JSON.parse(await R.export_conversations()).Sessions[0].Messages,Messages);
		assert.equal(R.Session.Id,Id);assert.equal(R.Session.Messages[0].Reading.Mode,"local");
		await R.persist();
	}
	finally { R.onunload();await R.SaveQueue; }
	const Final=await desktop_bundle(New,desktop_snapshot(H)), S=Final.Instance;
	try
	{
		assert.equal(S.Session.Id,Id);assert.equal(S.NoteSessions.Shelf.Data.Pinned[0],Id);
		assert.equal(S.Session.Messages[0].Reading.Mode,"local");
		assert.deepEqual(JSON.parse(await S.export_conversations()).Sessions[0].Messages,Messages);
	}
	finally { S.onunload(); }
});

test("passive reading stays temporary across saves, a real draft and a first send survive restart", async () =>
{
	const F=await desktop_fixture(codex_peer()), P=F.Instance;
	const Root=P.State.ActiveId;
	let Id:string;
	try
	{
		const Writes=P.Writes.Stats.submitted;
		for(let i=0;i<360;i++)
		{
			source_view(F,`course/${i}.md`,"sample"); F.emit("file-open"); await P.NoteSessions.flush();
		}
		assert.equal(P.Writes.Stats.submitted,Writes);
		assert.equal(P.State.Sessions.length,1); assert.equal(P.NoteSessions.Data.Links.length,0);
		Id=P.Session.Id;
		await P.reconnect(); await P.persist();
		assert.equal(P.Session.ThreadId,null);assert.equal(P.Session.Id,Id);
		const Saved=JSON.parse(await P.export_conversations());
		assert.equal(Saved.ActiveId,Root);assert.equal(Saved.Sessions.length,1);
		assert.equal(P.NoteSessions.Shelf.Data.Drafts.length,0);
		const V=F.Views.get("codex-sidebar-view")!({});
		V.Input={value:""}; V.sync_draft(); V.Input.value="先把条件列出来"; assert.equal(V.save_draft(),true);
		assert.equal(P.NoteSessions.Shelf.Data.Drafts[0].Id,Id);
		assert.equal(P.State.Sessions.length,1);
	}
	finally { P.onunload(); await P.SaveQueue; }
	const R=await desktop_fixture(codex_peer(),{Files:F.Files,Local:F.Local}), Q=R.Instance;
	try
	{
		source_view(R,"course/359.md","sample"); R.emit("file-open");await Q.NoteSessions.flush();
		assert.equal(Q.Session.Id,Id);
		const V=R.Views.get("codex-sidebar-view")!({}); V.Input={value:""}; V.refresh_quote=()=>{};V.sync_draft();
		assert.equal(V.Input.value,"先把条件列出来");
		await V.send_input("question"); await Q.SaveQueue;
		assert.equal(V.Input.value,""); assert.equal(Q.State.ActiveId,Id);
		assert.equal(Q.State.Sessions.length,2); assert.equal(Q.NoteSessions.Data.Links.length,1);
		assert.equal(Q.NoteSessions.Data.Links[0].Path,"course/359.md"); assert.equal(Q.NoteSessions.Data.Links[0].SessionId,Id);
		assert.equal(Q.NoteSessions.Shelf.Data.Drafts.length,0);
		assert.equal(JSON.parse(R.Files.get(Q.state_path())!).Sessions.at(-1).Messages[0].Text,"先把条件列出来");
	}
	finally { Q.onunload(); }
});

test("a first preview binds the original temporary note only after a valid edit; it never writes the file",async()=>{
	const F=await desktop_fixture(codex_peer()), P=F.Instance;
	try
	{
		const Text="由 $X'=3$ 得 $X(0)=x+3t$。";
		source_view(F,"解答.md",Text);F.emit("file-open");await P.NoteSessions.flush();const Id=P.Session.Id;
		const Source:any={Path:"解答.md",Mode:"编辑",Kind:"选区",Text,SelectedText:Text,Selection:{From:0,To:Text.length},
			Mapping:"源文本",Heading:"",LineStart:0,LineEnd:0,Truncated:false,CapturedAt:"test",Version:await version_of(Text)};
		P.Edits.Host.read_current=async()=>Text;P.Edits.Host.compare_write=()=>assert.fail("unexpected write");
		assert.equal(await P.send_chat("只核对符号",Source,null,{Mode:"edit",Scope:"captured"}),true,P.Status);
		assert.equal(P.State.ActiveId,Id);assert.equal(P.NoteSessions.Data.Links[0].SessionId,Id);
		assert.equal(P.Session.Messages[0].Task.Source.Path,"解答.md");assert.equal(P.Session.Messages[0].Task.Action,"edit");
		await P.SaveQueue;
	}
	finally { P.onunload(); }
});

test("a normal local Codex question sends only the click-time location; replay ignores refocus and keeps the two-input skill contract", async () =>
{
	const Calls: any[] = [], Http = codex_peer();
	const F = await desktop_fixture(async Params => { if(Params.body) { Calls.push(JSON.parse(Params.body)); } return Http(Params); });
	const P = F.Instance, V = F.Views.get("codex-sidebar-view")!({});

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
		assert.equal(P.NoteSessions.Data.Links[0].SessionId,P.Session.Id);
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
		const Requests: any[] = [], Http = codex_peer();
		const F = await desktop_fixture(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } return Http(Params); });
		const P = F.Instance, V = F.Views.get("codex-sidebar-view")!({});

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

test("the real send and resend paths freeze fractional PDF focus without reading bytes until the active tool asks", async () =>
{
	const Calls:any[]=[], Peer=codex_peer();
	const F=await desktop_fixture(async Params=>{ if(Params.body) { Calls.push(JSON.parse(Params.body)); } return Peer(Params); });
	const P=F.Instance;
	try
	{
		const {position_snapshot}=await import("../src/reading-position");
		const View={Left:.2,Top:.5,Right:.85,Bottom:1,Point:{X:.67,Y:.75},Rotation:90};
		let Current=position_snapshot("讲义.pdf","阅读",{Page:63,View}), Reads=0;
		P.Capture.reading_position=()=>Current;
		P.Capture.Pdf.open_lookup=async(Path:string)=>{
			assert.equal(Path,"讲义.pdf"); Reads++;
			return {Pages:80,Version:"d".repeat(64),check(){},
				async focus(Page:number,Rotation:number,Area:any){
					assert.equal(Page,63);assert.equal(Rotation,90);
					assert.ok(Area.Y<.75 && Area.Y+Area.Height>.75);
					return {Url:"synthetic-focus-only",Region:{...Area,PageWidth:800,PageHeight:700,Scale:1,Rotation}};
				}};
		};
		assert.equal(await P.send_chat("这里怎么算出来的？",null,null,{Mode:"ask"}),true);
		const User=P.Session.Messages.find((M:any)=>M.Role==="user");
		const Turns=()=>Calls.filter(C=>C.method==="turn/start").map(C=>C.params.input);
		assert.equal(Reads,0);assert.deepEqual(Turns()[0].map((I:any)=>I.type),["text","skill"]);
		assert.match(Turns()[0][0].text,/"tap":\[0\.67,0\.75\]/);
		Current=position_snapshot("另一本.pdf","阅读",{Page:3});
		const Sent:any[]=[],Write=P.Connection.send;
		P.Models[0].inputModalities=["text","image"];
		P.Connection.send=(M:any)=>Sent.push(M);
		await P.handle_request({id:52,method:"item/tool/call",params:{threadId:"fixture-thread",turnId:"fixture-turn",tool:"obsidian_pdf_read",arguments:{action:"focus"}}});
		P.Connection.send=Write;
		assert.equal(Sent[0].result.contentItems[1].imageUrl,"synthetic-focus-only");
		assert.equal(Reads,1);assert.equal(User.Sources[0].ImageKind,"region");
		assert.doesNotMatch(JSON.stringify(P.State),/synthetic-focus-only/);
		P.handle_message({method:"turn/completed",params:{threadId:"fixture-thread",turn:{id:"fixture-turn",status:"completed"}}});
		assert.equal(await P.resend_message(User.Id),true);
		assert.equal(Turns()[0][0].text,Turns()[1][0].text);
		assert.equal(Reads,1);
	}
	finally { P.onunload(); }
});

test("question actions never infer a preview from request text, including the former write-intent trigger", async () =>
{
	for(const Text of ["写一个简短的17题证明上去, 只需包含思路", "请修正这段证明", "解答"])
	for(const Mode of [undefined, "question"])
	{
		const { Instance } = await desktop_fixture(codex_peer());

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
	const Requests:any[]=[], http=codex_peer(), F=await desktop_fixture(async params=>{
		if(params.body) Requests.push(JSON.parse(params.body));return http(params);
	}), P=F.Instance, V=F.Views.get("codex-sidebar-view")!({});
	V.refresh_quote=()=>{};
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

test("ordinary desktop Codex edits use the two-input skilled turn and the local confirmation writer; replay never changes to current focus", async () =>
{
	const Requests: any[] = [];
	const { Instance, Local, Required } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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
		assert.ok(Required.includes("node:child_process"));
	}
	finally { Instance.onunload(); }
});

test("integrated follow-ups use saved math snapshots on Codex send and resend without editing notes or original answers", async () =>
{
	const Requests: any[] = [];
	const { Instance: P } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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
	const { Instance } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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
	const Ordinary = codex_peer();
	const F = await desktop_fixture(async Params => JSON.parse(Params.body ?? "null")?.method === "skills/list" ? { status: 200, json: { data: [] } } : Ordinary(Params));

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
	const { Instance } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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
	const { Instance } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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
	const { Instance } = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } }));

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

test("built mobile entry loads and initializes without Node, Electron or desktop adapter calls", async () =>
{
	const { Instance, Files, Required } = await mobile_fixture();
	assert.equal(Instance.needs_api_setup, true);
	assert.equal(Instance.State.Sessions.length, 1);
	assert.ok(Required.every(Name => ["obsidian", "@codemirror/state", "@codemirror/view"].includes(Name)));
	await Instance.persist();
	const Canonical = Instance.state_path();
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
		assert.notEqual(Restart.Instance.Session.Id, Original); assert.equal(Restart.Instance.State.ActiveId, Original);
		assert.ok(Restart.Instance.State.Sessions.some((Value: any) => Value.Id === Original));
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
		const Path = F.Instance.legacy_state_path(), Data = JSON.parse(F.Files.get(F.Instance.state_path())!); delete Data.SchemaVersion; Data.Settings.EditScope = Scope; Data.Settings.Completion = Completion;
		const History = JSON.stringify(Data.Sessions), LegacyRaw = JSON.stringify(Data), LegacyFiles = new Map([[Path, LegacyRaw]]);
		const Restart = await mobile_fixture(undefined, { Files: LegacyFiles, Local: F.Local });
		try
		{
			assert.equal(Restart.Instance.State.Settings.Completion,Completion ?? true);
			assert.equal(Restart.Instance.State.Settings.EditScope, "ai");
			assert.equal(JSON.stringify(Restart.Instance.State.Sessions), History);
			assert.equal(LegacyFiles.get(Path), LegacyRaw, "migration keeps the original legacy file unchanged");
			assert.ok([...LegacyFiles].some(([Key, Value]) => Key.startsWith(Path + ".pre-v2-") && Value === LegacyRaw));
			assert.equal(JSON.parse(LegacyFiles.get(Restart.Instance.state_path() + ".migration.json")!).Status, "committed");
			await Restart.Instance.persist(); assert.equal(JSON.parse(LegacyFiles.get(Restart.Instance.state_path())!).Settings.EditScope, "ai");
		}
		finally { Restart.Instance.onunload(); }
	}
});

test("local PDF turns submit only owned page images, preserve source on resend and reconnect, and keep raw images outside state", async () =>
{
	const Data = "data:image/jpeg;base64," + readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
	const Id=createHash("sha256").update(Data).digest("hex"), Requests:any[]=[];
	const {Instance}=await desktop_fixture(codex_peer(async P=>{Requests.push(JSON.parse(P.body));}));
	Instance.PdfImages = { get: async () => Data, clear: async () => {} };
	const Source: any = { Path: "original.pdf", Mode: "阅读", Kind: "当前位置", Text: "无文字层", SelectedText: "", Mapping: "PDF页图", Heading: "第 1 页", LineStart: null, LineEnd: null, Truncated: false, CapturedAt: "original-time", Version: "a".repeat(64), Pdf: { schemaVersion: 1, ReadOnly: true, PageCount: 3, Pages: [{ Number: 1, TextLayer: false, Image: { Id, ...jpeg_info(Data) } }] } };
	try
	{
		assert.equal(await Instance.send_message("解释扫描页", Source), true);
		const Turn = Requests.find(Value => Value.method === "turn/start");
		assert.equal(Turn.params.input.length, 3); assert.equal(Turn.params.input[1].name, "math-writing");
		assert.deepEqual(Turn.params.input[2], {type:"image",url:Data});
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
		assert.ok(!Requests.some(R=>R.method?.startsWith("bridge/")));
		await Instance.persist();
	}
	finally { Instance.onunload(); }
});

test("PDF sends fail before turn submission when original page cache or image modality is absent", async () =>
{
	const Data = "data:image/jpeg;base64," + readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
	const Id = createHash("sha256").update(Data).digest("hex");
	for(const Case of ["cache", "model"])
	{
		const Requests: any[] = [], Ordinary = codex_peer();
		const { Instance } = await desktop_fixture(async Params =>
		{
			const Body = Params.body ? JSON.parse(Params.body) : null;
			if(Body) { Requests.push(Body); }
			const Response = await Ordinary(Params);

			if(Body?.method === "model/list" && Case === "model") { Response.json.data[0].inputModalities = ["text"]; }
			return Response;
		});

		Instance.PdfImages = { get: async () => { throw new Error("原图缺失"); } };
		const Source: any = { Path: "original.pdf", Mode: "阅读", Kind: "当前位置", Text: "无文字层", SelectedText: "", Mapping: "PDF页图", Heading: "页 1", LineStart: null, LineEnd: null, Truncated: false, CapturedAt: "original-time", Pdf: { schemaVersion: 1, ReadOnly: true, PageCount: 1, Pages: [{ Number: 1, TextLayer: false, Image: { Id, ...jpeg_info(Data) } }] } };
		try
		{
			assert.equal(await Instance.send_message("解释", Source), false);
			assert.equal(Requests.some(Value => Value.method === "turn/start"), false);
			assert.match(Instance.Status, Case === "cache" ? /原图缺失/ : /不支持图像/);
			const User = Instance.Session.Messages.find((Value: any) => Value.Role === "user"); assert.ok(User, "a preparation failure preserves the original question before network work");
			assert.equal(User.Context.Path, "original.pdf"); assert.equal(User.Context.CapturedAt, "original-time");
			const Op = Instance.operation_state(User.OperationId); assert.equal(Op.Status, "local"); assert.notEqual(Op.Attempted, true);
		}
		finally { Instance.onunload(); }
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
	const Saved = JSON.parse(F.Files.get(P.state_path())!); assert.ok(!Saved.Sessions.some((S: any) => S.Id === Id)); assert.deepEqual(Saved.DeletedSessionIds, [Id]);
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
	P.State.Settings.Model = "original-updated-model"; const Saving = P.persist(); Release();
	await Promise.all([Removing, Saving]);
	const Saved = JSON.parse(F.Files.get(P.state_path())!); assert.ok(!Saved.Sessions.some((S: any) => S.Id === Id)); assert.equal(Saved.Settings.Model, "original-updated-model"); assert.equal(P.SessionDeleting, false); P.onunload();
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

test("cancelling connection preparation preserves the actual composer draft, quote and saved intent while late metadata cannot submit", async () =>
{
	const Gate = deferred(), Reached = deferred(), Requests: any[] = [], Ordinary = codex_peer();
	const F = await desktop_fixture(async Params =>
	{
		if(Params.body) { Requests.push(JSON.parse(Params.body)); }
		if(JSON.parse(Params.body).method === "initialize") { Reached.resolve(); await Gate.Promise; }
		return Ordinary(Params);
	}), P = F.Instance, View = F.Views.get("codex-sidebar-view")!({});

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
	let Submissions = 0, SavedAtPost: any, Fixture: Awaited<ReturnType<typeof mobile_fixture>>; const Ordinary = codex_peer();
	const Http = async (Params: any) =>
	{
		const Request = Params.body ? JSON.parse(Params.body) : null;
		if(Request?.method === "turn/start") { Submissions++; SavedAtPost = JSON.parse(Fixture.Files.get(Fixture.Instance.state_path())!).Sync.Operations.find((O: any) => O.Request?.threadId === Request.params.threadId); throw Error("fixture response lost after submission"); }
		return Ordinary(Params);
	};
	const F = await desktop_fixture(Http), P = F.Instance;
	Fixture = F;
	let Id = "", Prompt = "";
	try
	{
		assert.equal(await P.send_chat("核对 $[X,X]=0$", null, null), true, "unknown submission is accepted locally, never reported as not sent");
		const Message = P.Session.Messages.find((M: any) => M.Role === "user"); Id = Message.OperationId; Prompt = Message.Prompt;
		assert.equal(P.operation_state(Id).Status, "submission-unknown"); assert.equal(P.operation_state(Id).Attempted, true); assert.equal(Submissions, 1);
		assert.equal(SavedAtPost.Attempted, true, "attempt marker must be durable before the transport receives turn/start"); assert.equal(SavedAtPost.Status, "submission-unknown"); assert.equal(SavedAtPost.Request.input[0].text, Prompt);
		await P.stop_turn(); assert.equal(P.operation_state(Id).Status, "submission-unknown"); assert.equal(Submissions,1);
		await P.reconnect(); assert.equal(Submissions, 1); await assert.rejects(P.resume_operation(Id), /未知|盲目/); await P.persist();
	}
	finally { P.onunload(); }
	const R = await desktop_fixture(Http, { Files: F.Files, Local: F.Local });
	try
	{
		assert.equal(R.Instance.operation_state(Id).Status, "submission-unknown"); assert.equal(R.Instance.Session.Messages.find((M: any) => M.OperationId === Id).Prompt, Prompt);
		await R.Instance.ensure_connection(); await assert.rejects(R.Instance.resume_operation(Id), /未知|盲目/); assert.equal(Submissions, 1);
	}
	finally { R.Instance.onunload(); }
});

test("background events and duplicate versioned checkpoints stay in their original session and old completion cannot stop a newer turn", async () =>
{
	const Requests: any[] = [], F = await desktop_fixture(codex_peer(async Params => { if(Params.body) { Requests.push(JSON.parse(Params.body)); } })), P = F.Instance;

	try
	{
		assert.equal(await P.send_chat("解释交换子的线性", null, null), true);
		const A = P.Session, ThreadId = A.ThreadId, TurnId = P.TurnId, OperationId = A.Messages[0].OperationId;
		const B = { Id: "other-session", Title: "另一个会话", ThreadId: null, Messages: [{ Id: "b-original", Role: "user", Text: "保持本会话" }] }; P.State.Sessions.push(B); P.State.ActiveId = B.Id; P.restore_runtime();
		const BBefore = JSON.stringify(B), VisibleStatus = P.Status;
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: ThreadId, turnId: TurnId, itemId: "a-answer", delta: "固定 X" } });
		const Checkpoint = { Id: "a-answer", Role: "assistant", TurnId, Text: "固定 X 后, 展开 $[X,Y+Z]$ 核对线性.", CompletionStatus: "completed", SyncVersion: { Revision: 2, Digest: createHash("sha256").update("original complete checkpoint").digest("hex"), Origin: "original-bridge" } };
		for(let I=0;I<2;I++) { P.handle_message({method:"item/completed",params:{threadId:ThreadId,turnId:TurnId,item:{id:Checkpoint.Id,type:"agentMessage",text:Checkpoint.Text}}}); }
		assert.equal(A.Messages.filter((M: any) => M.Id === Checkpoint.Id).length, 1); assert.equal(A.Messages.find((M: any) => M.Id === Checkpoint.Id).Text, Checkpoint.Text);
		const Completed = { method: "turn/completed", params: { threadId: ThreadId, turn: { id: TurnId, status: "completed" } } };
		P.handle_message(Completed); P.handle_message(Completed);
		assert.equal(JSON.stringify(B), BBefore); assert.equal(P.Status, VisibleStatus); assert.equal(P.Busy, false); assert.equal(P.operation_state(OperationId).Status, "completed");
		assert.deepEqual([...P.edit_cache_context(JSON.stringify(["desktop", A.Id])).Turns], [TurnId]);
		P.State.ActiveId = A.Id; P.restore_runtime(); assert.equal(await P.send_chat("继续说明齐次性", null, null), true, JSON.stringify({ Status: P.Status, Runtime: P.RuntimeState, Busy: P.Busy, Switching: P.NoteSessions?.Switching, Operations: P.State.Sync?.Operations.map((O: any) => ({Id:O.Id,Status:O.Status,Conflicts:O.Conflicts?.map((C: any) => C.Reason)})) }));
		const NewTurn = P.TurnId; assert.notEqual(NewTurn, TurnId); assert.equal(P.Busy, true);
		P.handle_message(Completed); assert.equal(P.TurnId, NewTurn, "a duplicate old completion must not clear the active newer turn"); assert.equal(P.Busy, true); assert.equal(P.RuntimeState.Stage, "generating");
		assert.equal(Requests.filter(R => R.method === "turn/start").length, 2); await P.SaveQueue;
	}
	finally { P.onunload(); }
});

test("returning to a conversation with an unknown submission restores its pending runtime instead of permitting another turn", async () =>
{
	let Submissions = 0; const Ordinary = codex_peer(), F = await desktop_fixture(async Params =>
	{
		if(Params.body && JSON.parse(Params.body).method === "turn/start") { Submissions++; throw Error("original unknown receipt"); }
		return Ordinary(Params);
	}), P = F.Instance;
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
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	try
	{

		const S = P.Session, Local = { Id: "conflict-a", Role: "assistant", Text: "Original local proof" }, Remote = { ...Local, Text: "Original remote proof" };
		S.Messages = [Local];
		const C = { Key: JSON.stringify([S.Id, Local.Id]), Reason: "Original conflict", Local: structuredClone(Local), Remote };
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Operations: [], Conflicts: [C] };
		await P.persist();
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
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	try
	{
		P.Session.ThreadId = "original-stream"; P.Busy = true; P.TurnId = "original-turn";
		for(let I = 0; I < 400; I++) { P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-stream", turnId: "original-turn", itemId: "a", delta: "original".repeat(32) } }); }
		P.handle_message({ method: "item/completed", params: { threadId: "original-stream", turnId: "original-turn", item: { id: "a", type: "agentMessage", phase: "final_answer", text: "Final exact $x=1$" } } });
		P.handle_message({ method: "turn/completed", params: { threadId: "original-stream", turn: { id: "original-turn", status: "completed" } } });
		P.handle_message({ method: "item/agentMessage/delta", params: { threadId: "original-stream", turnId: "original-turn", itemId: "a", delta: "must not return" } });
		await P.persist(); assert.equal(P.Session.Messages[0].Text, "Final exact $x=1$");
		assert.equal(JSON.parse(F.Files.get(".obsidian/plugins/codex-sidebar/desktop-state-v2.json")!).Sessions[0].Messages[0].Text, "Final exact $x=1$");
		assert.ok(P.Checkpoints.Stats.checkpoints <= 3, "only actually fulfilled checkpoints count; terminal can supersede pending deltas");
	}
	finally { P.onunload(); }
});

test("queued old checkpoints cannot persist a future terminal operation before its final body is durable", async () =>
{
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	const Canonical = ".obsidian/plugins/codex-sidebar/desktop-state-v2.json";
	try
	{

		const S = P.Session;
		S.Messages = [{ Id: "original-answer", Role: "assistant", Text: "A", TurnId: "original-turn" }];
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Conflicts: [], Operations: [{ Id: "original-operation", Scope: "desktop:test", SessionId: S.Id, MessageId: "original-question", Input: { Prompt: "Original proof" }, Digest: "original-digest", Status: "running", Attempted: true, TurnId: "original-turn" }] };
		await P.persist();
		const Gate = deferred(), Blocked = P.Writes.enqueue(() => Gate.Promise);
		const Old = P.persist_snapshot(P.State, P.state_target(), "original-stream-checkpoint");
		S.Messages[0].Text = "AB"; S.Messages[0].CompletionStatus = "completed"; P.State.Sync.Operations[0].Status = "completed";
		const Write = P.app.vault.adapter.write;
		P.app.vault.adapter.write = async (Path: string, Text: string) =>
		{
			if(Path === Canonical + ".save.stage.json" && JSON.parse(Text).Sessions.some((V: any) => V.Messages.some((M: any) => M.Text === "AB"))) { throw Error("Original final staging failure"); }
			await Write(Path, Text);
		};
		const Final = P.persist(), Rejected = assert.rejects(Final, /final staging failure/);
		Gate.resolve(); await Blocked; await Old; await Rejected;
		const Durable = JSON.parse(F.Files.get(Canonical)!);
		assert.equal(Durable.Sessions.find((V: any) => V.Id === S.Id).Messages[0].Text, "A");
		assert.equal(Durable.Sync.Operations[0].Status, "running", "future operation status must not cross its body persistence barrier");
		assert.equal(JSON.parse(F.Files.get(Canonical + ".last-committed.json")!).Sync.Operations[0].Status, "running");
		P.app.vault.adapter.write = Write;
		await P.persist();
		const FinalDisk = JSON.parse(F.Files.get(Canonical)!);
		assert.equal(FinalDisk.Sessions.find((V: any) => V.Id === S.Id).Messages[0].Text, "AB");
		assert.equal(FinalDisk.Sync.Operations[0].Status, "completed");
	}
	finally { P.onunload(); }
});

test("a queued pre-confirmation snapshot cannot separate a durable conflict decision from its chosen message", async () =>
{
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	const Canonical = ".obsidian/plugins/codex-sidebar/desktop-state-v2.json", Committed: any[] = [];
	try
	{

		const S = P.Session, Local = { Id: "original-conflict", Role: "assistant", Text: "Original local" }, Remote = { ...Local, Text: "Original chosen remote" };
		S.Messages = [Local]; const C = { Key: JSON.stringify([S.Id, Local.Id]), Reason: "Original conflict", Local: structuredClone(Local), Remote };
		P.State.Sync = { SchemaVersion: 1, Scope: "desktop:test", Revision: 0, Versions: {}, Operations: [], Conflicts: [C] };
		await P.persist();
		const Write = P.app.vault.adapter.write;
		P.app.vault.adapter.write = async (Path: string, Text: string) => { await Write(Path, Text); if(Path === Canonical) { Committed.push(JSON.parse(Text)); } };
		const Gate = deferred(), Blocked = P.Writes.enqueue(() => Gate.Promise), Resolving = P.resolve_message_conflict(C.Key, "remote");
		F.Modals.at(-1)!.Buttons.find((B: any) => B.text === "确认采用此消息版本").click();
		for(let I = 0; I < 100 && P.Writes.pending < 2; I++) { await new Promise(Resolve => setTimeout(Resolve, 1)); }
		assert.equal(P.Writes.pending, 2, "confirmation must be queued before the older snapshot");
		const Stale = P.persist(); Gate.resolve(); await Blocked; await Stale; await Resolving;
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
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	try
	{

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
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	try
	{
		const S = P.Session, Local = { Id: "a", Role: "assistant", Text: "Original local" }, Remote = { ...Local, Text: "Original remote" };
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
	const F=await desktop_fixture(codex_peer()),P=F.Instance;
	try
	{
		P.Session.ThreadId="original-async-thread";P.Checkpoints.Interval=5;P.Checkpoints.ByteLimit=1;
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
 let Copies=0;const F=await desktop_fixture(codex_peer(),{Clone:((V:any)=>{if(V?.Sessions&&V?.Settings){Copies++;}return structuredClone(V);}) as typeof structuredClone}),P=F.Instance;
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
  let Copies=0,Bytes=0,Saves=0;const F=await desktop_fixture(codex_peer(),{Clone:((V:any)=>{if(V?.Sessions&&V?.Settings){Copies++;}return structuredClone(V);}) as typeof structuredClone}),P=F.Instance;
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

test("upgrade ignores paired hosts, retains the direct draft namespace and isolates setup on mobile", async () =>
{
	const Key = "codex-sidebar-remote:test", CacheId = randomUUID();
	const Legacy = JSON.stringify({ Enabled: true, Url: "https://retired.invalid", CacheId });
	const Local = new Map([[Key, Legacy]]);
	const Path = ".obsidian/plugins/codex-sidebar/remote-" + CacheId + "-state-v2.json";
	const DesktopPath = ".obsidian/plugins/codex-sidebar/desktop-state-v2.json";
	const Files = new Map([[Path, "untouched archive"], [DesktopPath, "not mobile data"]]);
	let Requests = 0;
	const F = await mobile_fixture(async () => { Requests++; throw Error("unexpected request"); }, { Local, Files });
	const P = F.Instance;
	try
	{
		assert.equal(P.needs_api_setup, true);
		assert.match(P.state_path(), /mobile-setup-.*-state-v2.json$/);
		assert.ok(P.draft_scope().endsWith(":" + CacheId));
		assert.equal(P.Remote, undefined); assert.equal(P.configure_remote, undefined);
		assert.equal(P.connection_label(), "尚未配置 API");
		F.Tabs[0].display();
		const Names = F.Settings.map(S => S.Name).join(" ");
		assert.match(Names, /API 直连/);
		assert.doesNotMatch(Names, /远程|桥接|配对|移动网络传输|Windows 本机 Agent|本机 Codex/);
		await assert.rejects(P.ensure_connection(), /配置 API/);
		let Opened = 0; P.open_api_setup = () => { Opened++; };
		await P.reconnect();
		for(const Mode of ["ask", "edit"]) { assert.equal(await P.send_chat("Original question", null, null, { Mode }), false); }
		assert.equal(Opened, 3); assert.equal(P.Session.Messages.length, 0);
		await P.persist();
		assert.equal(Requests + F.browser_requests(), 0);
		assert.equal(Files.get(Path), "untouched archive"); assert.equal(Files.get(DesktopPath), "not mobile data");
		assert.equal(Local.get(Key), Legacy);
	}
	finally { P.onunload(); }
	// Next launch no longer depends on a pairing record, even if the old app changes it.
	Local.set(Key, JSON.stringify({ Enabled: true, CacheId: randomUUID() }));
	const D = await desktop_fixture(codex_peer(), { Local });
	try
	{
		assert.equal(D.Instance.draft_scope(), "desktop:test:" + CacheId);
		assert.equal(D.Instance.state_path(), DesktopPath);
		assert.equal(D.Instance.connection_label(), "本机 Codex");
		await D.Instance.ensure_connection(); assert.ok(D.Instance.Models.length);
	}
	finally { D.Instance.onunload(); }
});

test("published client does not contain a bridge transport or pairing UI", () =>
{
	const Bundle = readFileSync("main.js", "utf8");
	assert.doesNotMatch(Bundle, /RemoteConnection|bridge\/(?:resume|pdf-images|completion)|远程服务地址|配对密钥|升级独立桥/);
});

test("session storage profile: same compiled host and synthetic histories", {skip: process.env.CODEX_SESSION_BENCH !== "1"}, async () =>
{
	const Probe=await desktop_fixture(codex_peer()), Host=Probe.Instance;
	Host.Session.ThreadId="synthetic-tools";
	Host.Session.Messages=Array.from({length:1024},(_,I)=>({Id:"m"+I,Role:"user",Text:"旧稿 "+I}));
	await Host.persist();
	const Count=Host.Writes.Stats.submitted, StartBurst=performance.now();
	for(let I=0;I<100;I++)
	{
		Host.handle_message({method:"item/completed",params:{threadId:"synthetic-tools",turnId:"turn",item:{id:"cmd"+I,type:"mcpToolCall"}}});
	}
	const Queued=Host.Writes.pending, Burst=performance.now()-StartBurst;
	await Host.SaveQueue;
	console.log("TOOL_BURST " + JSON.stringify({Writes:Host.Writes.Stats.submitted-Count,Queued,Burst,Total:performance.now()-StartBurst}));
	Host.onunload();
	for(const Size of [10000, 100000])
	{
		const F = await desktop_fixture(codex_peer()), P = F.Instance;
		const Adapter = P.app.vault.adapter, Write = Adapter.write;
		let Bytes = 0;
		Adapter.write = async (Path: string, Text: string) => { Bytes += Buffer.byteLength(Text); await Write(Path, Text); };
		const Id = (N: number) => "session-" + N;
		P.State.Sessions = Array.from({length: Size / 100}, (_, N) => ({
			Id: Id(N), Title: "原创引理 " + N, ThreadId: "thread-" + N,
			Messages: Array.from({length: 100}, (_, I) => ({
				Id: N + "-m-" + I, Role: I % 2 ? "assistant" : "user", TurnId: "turn-" + (I >> 1),
				Text: "原创推导 " + N + ":" + I + " $[H,E]=2E$.".repeat(6)
			}))
		}));
		P.State.ActiveId = Id(0);
		await P.persist();
		const Samples = [];
		for(let Pass = 0; Pass < 3; Pass++)
		{
			Bytes = 0;
			const Start = performance.now();
			await P.choose_session(Id((Pass+1)%2), true, { Current: () => true, Revisit: true });
			const Ready = performance.now();
			await P.SaveQueue;
			const Focus = performance.now(), FocusBytes = Bytes;
			const S = P.Session, Last = S.Messages.at(-1), Before = Last.Text;
			Bytes = 0;
			const Tick = performance.now();
			for(let I=0; I<100; I++)
			{
				P.handle_message({ method:"item/agentMessage/delta", params:{ threadId:S.ThreadId, turnId:Last.TurnId, itemId:Last.Id, delta:"x" } });
			}
			const Stream = performance.now();
			await P.Checkpoints.flush();
			assert.equal(Last.Text, Before + "x".repeat(100));
			Samples.push({ switchMs: Ready-Start, focusSavedMs: Focus-Start, focusBytes: FocusBytes, deltaMs: Stream-Tick, flushMs: performance.now()-Stream, flushBytes: Bytes });
		}
		const Files = new Map(F.Files);
		const Start = performance.now();
		const G = await desktop_fixture(codex_peer(), {Files,Local:F.Local});
		const RestartMs = performance.now() - Start;
		assert.equal(G.Instance.Session.Id, Id(1));
		assert.ok(G.Instance.Session.Messages.at(-1).Text.endsWith("x".repeat(200)));
		assert.equal(JSON.parse(await G.Instance.export_conversations()).Sessions.length, Size/100);
		const Restored=G.Instance, Disk=Restored.app.vault.adapter, Put=Disk.write;
		let SavedBytes=0;
		Disk.write=async (Path:string,Raw:string)=>{ SavedBytes+=Buffer.byteLength(Raw); await Put(Path,Raw); };
		const ColdStart=performance.now();
		await Restored.choose_session(Id(2),true,{Current:()=>true, Revisit:true});
		const FirstVisitMs=performance.now()-ColdStart;
		await Restored.SaveQueue;
		const Msg=Restored.Session.Messages.at(-1);
		assert.equal(Msg.Id,"2-m-99");
		Msg.CompletionStatus="completed"; Msg.Text+="final";
		SavedBytes=0;
		const Barrier=performance.now();
		await Restored.persist();
		const CommitMs=performance.now()-Barrier;
		const H=await desktop_fixture(codex_peer(),{Files:new Map(G.Files),Local:F.Local});
		assert.equal(H.Instance.Session.Messages.at(-1).Text,Msg.Text);
		H.Instance.onunload();
		console.log("SESSION_BENCH " + JSON.stringify({Size,Samples,RestartMs,FirstVisitMs,CommitMs,SavedBytes}));
		G.Instance.onunload(); P.onunload();
		await Promise.all([G.Instance.SaveQueue,P.SaveQueue]);
	}
});

test("paged desktop sessions survive manual and automatic switches, full export and a v2 rollback",async () =>
{
	const F = await desktop_fixture(codex_peer()), P = F.Instance;
	const Sessions = Array.from({length:11},(_,N)=>({
		Id:"id-"+N,Title:"引理 "+N,ThreadId:null,Messages:Array.from({length:100},(_,I)=>({
			Id:N+"-m-"+I,Role:I%2?"assistant":"user",Text:"原文 "+N+":"+I+" $T^*$"
		}))
	}));
	P.State.Sessions=structuredClone(Sessions); P.State.ActiveId=Sessions[0].Id;
	await P.persist();
	const Path = P.state_path(), Files = new Map(F.Files);
	assert.equal(JSON.parse(Files.get(Path) as string).SchemaVersion,3);
	const G = await desktop_fixture(codex_peer(),{Files, Local:F.Local}), Q=G.Instance;
	try
	{
		assert.ok(Q.State.Sessions[1].StoredPages);
		await Q.choose_session("id-1",true,{Current:()=>true, Revisit:true});
		await Q.SaveQueue;
		assert.equal(Q.Session.Messages[99].Text,Sessions[1].Messages[99].Text);
		await Q.choose_session("id-3");
		assert.equal(Q.Session.Id,"id-3");
		assert.ok(Q.State.Sessions[2].StoredPages);
		const Check = (List:any[])=>assert.deepEqual(List.map(S=>[S.Id,S.Messages]),Sessions.map(S=>[S.Id,S.Messages]));
		Check(JSON.parse(await Q.export_conversations()).Sessions);
		const Compatible=await Q.export_conversations(true), Copy=JSON.parse(Compatible);
		Check(Copy.Sessions);
		assert.equal(Copy.SchemaVersion,2);
		assert.ok(Copy.Settings && Copy.Sessions.every((S:any)=>!S.StoredPages));
		assert.ok(Q.State.Sessions[2].StoredPages);
		const Previous=process.env.CODEX_SIDEBAR_TEST_BUNDLE;
		if(process.env.CODEX_ROLLBACK_TEST_BUNDLE) { process.env.CODEX_SIDEBAR_TEST_BUNDLE=process.env.CODEX_ROLLBACK_TEST_BUNDLE; }
		try
		{
			const R=await desktop_fixture(codex_peer(),{Files:new Map([[Path,Compatible]]), Local:F.Local});
			try
			{
				assert.equal(R.Instance.Session.Id,"id-3");
				Check(JSON.parse(await R.Instance.export_conversations()).Sessions);
			}
			finally { R.Instance.onunload(); }
		}
		finally { if(Previous) { process.env.CODEX_SIDEBAR_TEST_BUNDLE=Previous; } else { delete process.env.CODEX_SIDEBAR_TEST_BUNDLE; } }
		const S=Q.Session;
		await Q.delete_session(S.Id,JSON.stringify([S.Id,S.Title,S.Messages]));
		const Remaining=JSON.parse(await Q.export_conversations());
		assert.equal(Remaining.Sessions.length,10);
		assert.equal(Q.Session.Messages.length,100);
		assert.ok(Remaining.DeletedSessionIds.includes(S.Id));
	}
	finally { Q.onunload(); P.onunload(); }
});

test("mobile buffered API in paged storage restores the scoped key alias, history and new reply without resubmission", async () =>
{
	const Alias="fixture-remembered", Secret="synthetic-mobile-test", Model="deepseek-v4.1-flash";
	const Secrets=new Map([[Alias,Secret]]);
	let Posts=0;
	const Http=async (Params:any)=>
	{
		if(Params.method==="GET") { return {status:200,json:{data:[{id:Model,api:{"chat-completions":{}}}]}}; }
		assert.equal(Params.headers.Authorization,"Bearer "+Secret);
		Posts++;
		return {status:200,json:{id:"fixture",model:Model,choices:[{message:{content:"原创建议"},finish_reason:"stop"}]}};
	};
	const F=await mobile_fixture(Http,{Secrets}), P=F.Instance;
	await F.activate_backend({Kind:"api",Provider:"opencode",Model,Stream:"buffered",HistoryTools:false},"",[{Id:Model,Protocol:"chat"}],Alias);
	P.State.Sessions.push({Id:"archive",Title:"long",ThreadId:null,Messages:Array.from({length:1025},(_,I)=>({Id:"m"+I,Text:"旧稿 "+I,Role:"user"}))});
	await P.persist();
	const Path=P.state_path();
	assert.ok(Path.includes("backend-")); assert.equal(JSON.parse(F.Files.get(Path)!).SchemaVersion,3);
	const G=await mobile_fixture(Http,{Files:new Map(F.Files),Local:F.Local,Secrets}), Q=G.Instance;
	try
	{
		assert.ok(Q.State.Sessions[1].StoredPages);
		await Q.ensure_connection();
		assert.equal(await Q.send_message("仅供测试",null),true);
		for(let I=0;I<200 && (Q.Busy || Q.BackendSaveBlocked);I++) { await new Promise(R=>setTimeout(R,5)); }
		await Q.SaveQueue;
		const R=await mobile_fixture(Http,{Files:new Map(G.Files),Local:G.Local,Secrets});
		try
		{
			assert.equal(R.Instance.Session.Messages.at(-1).Text,"原创建议");
			assert.equal(JSON.parse(await R.Instance.export_conversations()).Sessions[1].Messages.length,1025);
			assert.equal(Posts,1); assert.ok(![...R.Files.values()].some(Text=>Text.includes(Secret)));
		}
		finally { R.Instance.onunload(); }
	}
	finally { Q.onunload(); P.onunload(); }
});

test("tool status bursts do not enqueue snapshots; item barriers survive restart before a terminal notification", async () =>
{
	const F=await desktop_fixture(codex_peer()), P=F.Instance;
	const Session=P.Session;
	Session.ThreadId="test-thread";
	Session.Messages=Array.from({length:1024},(_,I)=>({Id:"m"+I,Role:"user",Text:"旧稿 "+I}));
	await P.persist();
	const Before=P.Writes.Stats.submitted;
	const Emit=(method:string,params:any)=>P.handle_message({method,params:{threadId:"test-thread",turnId:"t1",...params}});
	for(let I=0;I<100;I++) { Emit("item/completed",{item:{id:"cmd"+I,type:"mcpToolCall"}}); }
	assert.equal(P.Writes.Stats.submitted,Before);
	Emit("item/reasoning/summaryTextDelta",{itemId:"r1",summaryIndex:0,delta:"阶段摘要"});
	Emit("item/completed",{item:{id:"r1",type:"reasoning",summary:[]}});
	Emit("item/completed",{item:{id:"a1",type:"agentMessage",text:"第一版",phase:"final_answer"}});
	const Last=Session.Messages.at(-1);
	Last.Text="新正文";
	await P.SaveQueue;
	const Load=async ()=>(await desktop_fixture(codex_peer(),{Files:new Map(F.Files),Local:F.Local})).Instance;
	const Q=await Load();
	try
	{
		assert.equal(Q.Session.Messages.at(-2).Text,"阶段摘要");
		assert.equal(Q.Session.Messages.at(-1).Text,"第一版");
		assert.equal(Q.Session.Messages.at(-1).Phase,"final_answer");
		assert.equal(Q.Session.Messages.at(-1).CompletionStatus,undefined);
		Emit("turn/completed",{turn:{id:"t1",status:"completed"}});
		await P.SaveQueue;
		const R=await Load();
		try
		{
			assert.equal(R.Session.Messages.at(-1).Text,"新正文");
			assert.equal(R.Session.Messages.at(-1).CompletionStatus,"completed");
			assert.equal(R.Session.Messages.length,1026);
			assert.equal(JSON.parse(F.Files.get(P.state_path())!).Fragments.length,0);
		}
		finally { R.onunload(); }
	}
	finally { P.onunload(); Q.onunload(); }
});

test("unrelated vault renames stay idle; a cold quoted source follows directory and note moves without moving original evidence",async () =>
{
	const F=await desktop_fixture(codex_peer()), P=F.Instance;
	const Messages=Array.from({length:1024},(_,I)=>({Id:"q"+I,Role:"user",Text:"引用 "+I}));
	Object.assign(Messages[0],{Quote:{Text:"原文",SourceReferences:[{Path:"原目录/旧名.md"}]},Context:{Path:"原目录/旧名.md"}});
	P.State.Sessions.push({Id:"cold",Title:"冷历史",Messages,ThreadId:null});
	await P.persist();
	const R=await desktop_fixture(codex_peer(),{Files:new Map(F.Files),Local:F.Local}), Q=R.Instance;
	try
	{
		const Cold=Q.State.Sessions[1], Before=Q.Writes.Stats.submitted;
		for(let I=0;I<100;I++) { R.emit("vault:rename",{path:"新"+I+".md"},"另外"+I+".md"); }
		assert.equal(Q.Writes.Stats.submitted,Before);assert.ok(!Cold.PendingSourceMoves);
		R.emit("vault:rename",{path:"新目录"},"原目录");
		R.emit("vault:rename",{path:"新目录/新名.md"},"新目录/旧名.md");
		await Q.SaveQueue;
		assert.ok(Cold.StoredPages && !Cold.Messages.length);
		assert.equal(Q.Writes.Stats.submitted,Before+2);
		const H=await desktop_fixture(codex_peer(),{Files:new Map(R.Files),Local:R.Local});
		try
		{
			await H.Instance.choose_session("cold");
			const First=H.Instance.Session.Messages[0];
			assert.equal(First.Quote.SourceReferences[0].CurrentPath,"新目录/新名.md");
			assert.equal(First.Context.Path,"原目录/旧名.md");
			assert.equal(First.Quote.SourceReferences[0].Path,"原目录/旧名.md");
		}
		finally { H.Instance.onunload(); }
	}
	finally { Q.onunload(); P.onunload(); }
});

test("connection settles without another user action; a transient model retry belongs only to the live turn",async()=>{
	const F=await desktop_fixture(codex_peer()),p=F.Instance, paintings:string[]=[];
	try
	{
		const refresh=p.refresh.bind(p);
		p.refresh=()=>{paintings.push(p.ConnectionState.Label);refresh();};
		await p.ensure_connection();
		assert.ok(paintings.includes("连接中"));
		assert.equal(paintings.at(-1),"已连接");assert.equal(p.ConnectionState.Request,"空闲");
		assert.equal(await p.send_chat("说明线性",null,null),true,p.Status);
		const error=(turnId:string)=>p.handle_message({method:"error",params:{threadId:"fixture-thread",turnId,willRetry:true,error:{message:"temporary"}}});
		error("old");assert.equal(p.ConnectionState.Request,"正在回答");
		error("fixture-turn");assert.equal(p.ConnectionState.Label,"已连接");assert.equal(p.ConnectionState.Request,"模型服务重试中");
		p.handle_message({method:"item/agentMessage/delta",params:{threadId:"fixture-thread",turnId:"fixture-turn",itemId:"a",delta:"线性"}});
		assert.equal(p.ConnectionState.Request,"正在回答");
		p.handle_message({method:"turn/completed",params:{threadId:"fixture-thread",turn:{id:"fixture-turn",status:"completed"}}});
		error("fixture-turn");assert.equal(p.ConnectionState.Request,"空闲");
		await p.SaveQueue;
	}
	finally { p.onunload(); }
});

for(const crop of [false,true])test("local Codex reads the original PDF after "+(crop?"box selection":"position only")+"; evidence survives without tool payloads", async () =>
{
	const calls:any[]=[], replies:any[]=[];
	const {Instance:p,Files,Local}=await desktop_fixture(codex_peer(async Params=>{ if(Params.body)calls.push(JSON.parse(Params.body)); }));
	try
	{
		const {position_snapshot}=await import("../src/reading-position");
		const position=position_snapshot("示例.pdf","阅读",{Page:2});
		const data="data:image/jpeg;base64,"+readFileSync("examples/pdf/scanned-page.jpg").toString("base64");
		const image={Id:"a".repeat(64),...jpeg_info(data)};
		const region={X:0,Y:0,Width:.5,Height:.5,PageWidth:2*image.Width,PageHeight:2*image.Height,Rotation:0,Scale:1};
		const box={...position,ReadingPage:undefined,Kind:"选区",Mapping:"PDF页图",Version:"a".repeat(64),
			Pdf:{schemaVersion:2,ReadOnly:true,PageCount:96,Pages:[{Number:2,TextLayer:false,Image:image,Kind:"region",Region:region}]}};
		p.PdfImages={get:async()=>data,clear:async()=>{}};
		assert.equal(await p.send_message("原方程是什么？",crop?box:position),true,p.Status);
		p.Capture.Snapshot={...position,Path:"另一本.pdf"};
		const start=calls.find(c=>c.method==="thread/start").params;
		assert.ok(start.dynamicTools.some((t:any)=>t.name==="obsidian_pdf_read"));
		assert.match(start.developerInstructions,/obsidian_pdf_read/);
		assert.doesNotMatch(start.developerInstructions,/每轮最多两张图|补图合计每轮最多两张/);
		assert.match(start.developerInstructions,/手动附件不限制补读/);
		assert.match(start.developerInstructions,/outline 查书签目录/);
		assert.ok(start.dynamicTools.find((t:any)=>t.name==="obsidian_pdf_read").inputSchema.properties.action.enum.includes("outline"));
		assert.deepEqual(calls.find(c=>c.method==="turn/start").params.input.map((i:any)=>i.type),crop?["text","skill","image"]:["text","skill"]);
		p.Connection.send=(msg:any)=>replies.push(msg);
		p.Models[0].inputModalities=["text","image"];
		let reads=0;
		p.Capture.Pdf.open_lookup=async(path:string)=>{
			assert.equal(path,"示例.pdf");reads++;
			return {Pages:96,Version:"a".repeat(64),check(){},
				async outline(){return {outline:[{title:"PRIVATE_BOOKMARK",page:74,depth:1}],has_bookmarks:true};},
				async text(page:number){return page===1?"v_t+3v_x=2 (4.16)":page===2?"":"条件";},async image(){return "mock-image-only";}};
		};
		const run=async(args:any,turnId="fixture-turn")=>{
			const id=replies.length;
			await p.handle_request({id,method:"item/tool/call",params:{threadId:"fixture-thread",turnId,tool:"obsidian_pdf_read",arguments:args}});
			assert.equal(replies.length,id+1);return replies[id].result;
		};
		assert.equal((await run({action:"read"},"wrong-turn")).success,false);assert.equal(reads,0);
		const blank=JSON.parse((await run({action:"read"})).contentItems[0].text);
		assert.deepEqual(blank.empty_text_pages,[2]);assert.match(blank.next_if_needed,/page:2/);
		assert.match(blank.next_if_needed,/image\(r\.slice/);
		assert.equal((await run({action:"search",query:"DO_NOT_SAVE_QUERY"})).success,true);
		const text=await run({action:"search",query:"4.16"});
		assert.equal(text.success,true,text.contentItems[0].text);
		assert.match(text.contentItems[0].text,/3v_x/);
		assert.equal((await run({action:"read",page:1})).success,true);
		const toc=await run({action:"outline"});
		assert.equal(JSON.parse(toc.contentItems[0].text).outline[0].page,74);
		for(const page of [2,1,3,2,74])
		{
			const image=await run({action:"image",page});
			assert.equal(image.contentItems[1]?.imageUrl,"mock-image-only");
			assert.equal(JSON.parse(image.contentItems[0].text).page,page);
		}
		assert.equal((await run({action:"image",page:97})).success,false);
		assert.equal((await run({action:"outline",path:"另一本.pdf"})).success,false);
		assert.equal(reads,1);
		const user=p.Session.Messages.find((m:any)=>m.Role==="user");
		if(crop)assert.equal(user.Sources[0].ImageKind,"region");
		assert.deepEqual(Array.from(user.Sources.filter((s:any)=>s.Purpose==="read" && !s.ImageKind),(s:any)=>s.Page),[1]);
		assert.deepEqual(Array.from(user.Sources.filter((s:any)=>s.Purpose==="read" && s.ImageKind==="page"),(s:any)=>s.Page),[2,1,3,74]);
		const trace=JSON.stringify(user.Reading);
		assert.deepEqual(JSON.parse(trace).Entries.map((e:any)=>e.Outcome),["empty","miss","returned","returned","returned",...Array(5).fill("returned"),"failed","failed"]);
		assert.equal(user.Reading.Entries[4].Outline,true);assert.equal(user.Reading.Entries[4].Hits,undefined);
		assert.deepEqual(JSON.parse(trace).Entries.at(-1),{Kind:"pdf-search",Outcome:"failed",Outline:true});
		assert.deepEqual(JSON.parse(trace).Entries[2].Hits,[1]);assert.equal(user.Reading.PdfVersion,"a".repeat(64));
		assert.doesNotMatch(JSON.stringify(p.State),/mock-image-only|v_t\+3v_x|DO_NOT_SAVE_QUERY|PRIVATE_BOOKMARK/);
		assert.equal(calls.filter(c=>c.method==="turn/start").length,1);
		p.handle_message({method:"item/completed",params:{threadId:"fixture-thread",turnId:"fixture-turn",item:{id:"read-final",type:"agentMessage",phase:"final_answer",text:"见上一页。"}}});
		p.handle_message({method:"turn/completed",params:{threadId:"fixture-thread",turn:{id:"fixture-turn",status:"completed"}}});
		assert.equal(p.PdfLookupTurn,undefined);
		assert.equal((await run({action:"read"})).success,false);
		assert.equal(JSON.stringify(user.Reading),trace);
		await p.SaveQueue;
		const R=await desktop_fixture(codex_peer(),{Files:new Map(Files),Local});
		try
		{
			const Q=R.Instance.Session.Messages.find((m:any)=>m.Id===user.Id);
			assert.deepEqual(JSON.parse(JSON.stringify(Q.Reading)),JSON.parse(trace));
			assert.deepEqual(JSON.parse(JSON.stringify(Q.Sources)),JSON.parse(JSON.stringify(user.Sources)));
			assert.doesNotMatch(JSON.stringify(Q),/mock-image-only|PRIVATE_BOOKMARK/);
			assert.doesNotMatch(Q.Prompt,/mock-image-only|v_t\+3v_x|DO_NOT_SAVE_QUERY/);
		}
		finally { R.Instance.onunload(); }
	}
	finally {p.onunload();}
});

test("an edit on a crowded live thread restores bounded history once in the same conversation, without resubmitting", async () => {
 const calls:any[]=[];
 const {Instance:p}=await desktop_fixture(codex_peer(async a=>{ if(a.body)calls.push(JSON.parse(a.body)); }));
 const original="前文\n\n甲乙丙\n\n下文";
 p.Edits.Host.read_current=async()=>original;
 const src={Path:"scratch.md",Mode:"编辑",Kind:"选区",Text:"甲乙丙",SelectedText:"甲乙丙",Selection:{From:4,To:7},Mapping:"源文本",
  Heading:"",LineStart:2,LineEnd:2,Truncated:false,CapturedAt:"original-time",Version:await version_of(original)};
 const start=()=>calls.filter(c=>c.method==="thread/start"),turns=()=>calls.filter(c=>c.method==="turn/start");
 const finish=(threadId:string,id:string)=>p.handle_message({method:"turn/completed",params:{threadId,turn:{id,status:"completed"}}});
 try{
  const sid=p.Session.Id;
  assert.equal(await p.send_chat("先解释一下",null,null),true);
  const first=p.Session.Messages[0].Id;
  const threadId="fixture-thread";
  p.handle_message({method:"thread/tokenUsage/updated",params:{threadId,tokenUsage:{last:{totalTokens:80000},total:{totalTokens:120000},modelContextWindow:100000}}});
  finish(threadId,"fixture-turn");
  assert.equal(await p.send_chat("只修正笔误",src,null,{Mode:"edit",Scope:"ai"}),true,p.Status);
  assert.equal(start().length,2);
  assert.equal(turns().length,2);
  assert.equal(turns()[1].params.threadId,"fixture-thread-2");
  assert.equal(turns()[1].params.input[1].name,"math-writing");
  assert.equal(p.Session.Id,sid);assert.equal(p.Session.Messages[0].Id,first);
  assert.ok(p.Session.Messages.at(-1).InputLedger.IncludedMessageIds.includes(first));
  assert.ok(calls.some(c=>c.method==="thread/inject_items"&&c.params.threadId==="fixture-thread-2"&&JSON.stringify(c.params.items).includes("先解释一下")));
  finish("fixture-thread-2","fixture-turn-2");
  assert.equal(await p.send_chat("再检查一遍",src,null,{Mode:"edit",Scope:"ai"}),true,p.Status);
  assert.equal(start().length,2);assert.equal(turns().length,3);
  assert.equal(p.Edits.Store.Data.Writes.length,0);
 }finally{p.onunload();}
});

function runtime_cache()
{
	const root = "C:/fixture/OpenAI/Codex/bin/";
	const dirs = ["1","2","3","4"].map(n => n.repeat(16));
	const path = (n:number) => root + dirs[n-1] + "/codex.exe";
	const complete = new Set([1]);
	const timers = new Set<() => void>();
	const fs = {
		readdirSync: () => dirs.map(name => ({ name, isDirectory: () => true })),
		statSync: (file:string) => {
			const n = dirs.findIndex(name => file.includes(name)) + 1;
			if(!n || !complete.has(n) && file.endsWith("codex-code-mode-host.exe")) { throw Error("missing"); }
			return { size:1, isFile:()=>true, mtimeMs:n };
		}
	};
	return {
		fs, complete, path, timers, launched: [] as string[],
		interval(fn:()=>void, ms:number) {
			if(ms !== 30000) { return setInterval(fn, ms); }
			timers.add(fn); return fn;
		},
		clear(id:any) { if(!timers.delete(id)) { clearInterval(id); } },
		tick() { for(const fn of [...timers]) { fn(); } }
	};
}

async function local_runtime()
{
	const Cache = runtime_cache(), calls:any[] = [];
	const {Instance:p, Notices} = await desktop_fixture(codex_peer(async a=>{ if(a.body) { calls.push(JSON.parse(a.body)); } }), {Cache});
	// The configured cache entry has already been removed at initial launch.
	p.State.Settings.CliPath = Cache.path(4);
	await p.ensure_connection();
	assert.deepEqual(Cache.launched,[Cache.path(1)]);
	assert.equal(Cache.timers.size,1);
	const turns = () => calls.filter(c=>c.method==="turn/start");
	const finish = () => p.handle_message({method:"turn/completed",params:{threadId:p.Session.ThreadId,turn:{id:p.TurnId,status:"completed"}}});
	return {p, Cache, calls, turns, finish, Notices};
}

test("idle health check uses the running cache, skips healthy pins, replaces once and cleans up its monitor",async()=>{
	const {p,Cache,turns,Notices} = await local_runtime();
	try {
		Cache.complete.add(2); Cache.complete.add(3);
		Cache.tick(); assert.equal(Cache.launched.length,1);
		const old = p.Connection, late = [...Cache.timers][0];
		Cache.complete.delete(1);
		Cache.tick(); Cache.tick();
		await wait_until(()=>p.Connection!==old&&!p.Connecting,"automatic reconnect");
		assert.deepEqual(Cache.launched,[Cache.path(1),Cache.path(3)]);
		assert.equal(Cache.timers.size,1);
		late(); Cache.tick();
		assert.equal(Cache.launched.length,2);
		assert.equal(turns().length,0);
		assert.equal(p.State.Settings.CliPath,Cache.path(4));
		assert.ok(Notices.some(n=>String(n).includes("自动重连")));
	} finally {p.onunload();}
	assert.equal(Cache.timers.size,0);
});

test("preflight reconnect restores the same session and sends one turn with original settings and PDF position",async()=>{
	const {p,Cache,turns,finish,calls}=await local_runtime();
	try {
		const sid=p.Session.Id;
		assert.equal(await p.send_chat("历史第一问",null,null),true);
		const id=p.Session.Messages[0].Id;
		finish(); await p.SaveQueue;
		const before=JSON.stringify(p.State.Settings);
		Cache.complete.delete(1); Cache.complete.add(2);
		const {position_snapshot}=await import("../src/reading-position");
		const source=position_snapshot("示例.pdf","阅读",{Page:2});
		assert.equal(await p.send_chat("核对这页",source,null),true,p.Status);
		assert.deepEqual(Cache.launched,[Cache.path(1),Cache.path(2)]);
		assert.equal(turns().length,2);
		assert.equal(turns()[1].params.threadId,"fixture-thread-2");
		assert.equal(turns()[1].params.input[1].name,"math-writing");
		assert.ok(calls.some(c=>c.method==="thread/inject_items"&&c.params.threadId==="fixture-thread-2"&&JSON.stringify(c.params.items).includes("历史第一问")));
		assert.ok(calls.filter(c=>c.method==="thread/start").at(-1).params.dynamicTools.some((t:any)=>t.name==="obsidian_pdf_read"));
		assert.equal(p.Session.Id,sid); assert.equal(p.Session.Messages[0].Id,id);
		assert.equal(p.Session.Messages.at(-1).Context.ReadingPage,2);
		assert.equal(JSON.stringify(p.State.Settings),before);
		finish();
	} finally {p.onunload();}
});

test("a running or unresolved turn keeps its app-server until completion, never replaying inference",async()=>{
	const {p,Cache,turns,finish}=await local_runtime();
	try {
		await p.send_chat("当前问题",null,null);
		const old=p.Connection;
		Cache.complete.delete(1);Cache.complete.add(2);
		Cache.tick();await p.ensure_connection();
		assert.equal(p.Connection,old);
		assert.ok(p.Busy);
		finish();
		await wait_until(()=>p.Connection!==old&&!p.Connecting,"deferred replacement after terminal save");
		assert.equal(turns().length,1); assert.equal(p.Session.Messages[0].CompletionStatus,"completed");
		await p.send_chat("待核对",null,null);
		const live=p.Connection;
		p.handle_message({method:"backend/result-unknown",params:{threadId:p.Session.ThreadId,turn:{id:p.TurnId}}});
		assert.equal(p.Runtime.Stage,"submission-unknown");
		Cache.complete.clear();Cache.complete.add(3);
		Cache.tick();await p.ensure_connection();
		assert.equal(p.Connection,live);assert.equal(turns().length,2);
	} finally {p.onunload();}
});

test("no complete sibling keeps the old connection and local intent; later recovery never submits it",async()=>{
	const {p,Cache,turns,Notices}=await local_runtime();
	try {
		const old=p.Connection;
		Cache.complete.clear();Cache.tick();await Promise.resolve();Cache.tick();await Promise.resolve();
		assert.equal(Notices.filter(n=>String(n).includes("运行包不完整")).length,1);
		assert.equal(p.ConnectionState.Label,"工具缺失");
		assert.equal(await p.send_chat("请保留",null,null),false);
		assert.equal(p.Connection,old);
		assert.equal(p.Session.Messages.at(-1).Text,"请保留");
		assert.equal(turns().length,0);
		await p.SaveQueue;
		Cache.complete.add(2);Cache.tick();
		await wait_until(()=>p.Connection!==old&&!p.Connecting,"retry on complete package");
		assert.equal(p.ConnectionState.Label,"已连接");
		assert.equal(turns().length,0);
		assert.equal(p.Session.Messages.at(-1).Text,"请保留");
	} finally {p.onunload();}
});
