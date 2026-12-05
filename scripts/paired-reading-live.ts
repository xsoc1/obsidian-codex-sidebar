import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodexConnection, type RpcMessage } from "../src/rpc";
import { math_writing_skill, skill_input } from "../src/skills";
import { DefaultInstructions, build_prompt, snapshot_instructions, instruction_items, type ContextSnapshot } from "../src/prompt";
import { ProductVersion } from "../src/version";
import { make_pair, excerpt, pair_choice } from "../src/paired-reading";
async function main(): Promise<void>
{
	if(process.env.CODEX_PAIR_LIVE !== "1" || !process.env.CODEX_POLICY_CLI) { throw Error("Set CODEX_PAIR_LIVE=1 and CODEX_POLICY_CLI for one isolated original request"); }
	const Directory = mkdtempSync(join(tmpdir(), "codex-pair-")), Workspace = join(Directory, "workspace"); mkdirSync(Workspace);
	writeFileSync(join(Workspace, "AGENTS.md"), "# Original isolated test\nUse supplied original snapshots and enabled math-writing only. Read-only. No private notes/auth/config or filesystem changes. Do not inspect test logs or other directories.\n");
	const Texts = new Map<string, Map<string, string>>(), Done = new Map<string, any>(), Waiting = new Map<string, (Value: any) => void>();
	const Connection = new CodexConnection(process.env.CODEX_POLICY_CLI, Workspace, (M: RpcMessage) =>
	{
		if(M.id !== undefined && M.method) { Connection.send({ id: M.id, error: { code: -32601, message: "No extra tools/approvals" } }); return; }
		const P = M.params;
		if(M.method === "item/completed" && P.item.type === "agentMessage" && P.item.phase !== "commentary")
		{
			const Parts = Texts.get(P.turnId) ?? new Map(); Parts.set(P.item.id, P.item.text); Texts.set(P.turnId, Parts);
		}
		if(M.method === "turn/completed") { Done.set(P.turn.id, P.turn); Waiting.get(P.turn.id)?.(P.turn); }
	}, E => process.stderr.write(String(E) + "\n"));
	console.log(JSON.stringify({ directory: Directory }));
	try
	{
		await Connection.request("initialize", { clientInfo: { name: "obsidian_paired_reading", version: ProductVersion }, capabilities: { experimentalApi: true } }); Connection.send({ method: "initialized", params: {} });
		const Skill = math_writing_skill(await Connection.request("skills/list", { cwds: [Workspace], forceReload: true }), Workspace);
		const SkillVersion = readFileSync(Skill.path, "utf8").match(/version:\s*"?([^"\r\n]+)/)?.[1] ?? "unconfirmed";
		const Models = (await Connection.request("model/list", { limit: 100, includeHidden: false })).data, Model = Models.find((M: any) => M.isDefault) ?? Models[0]; assert.ok(Model);
		const Effort = Model.supportedReasoningEfforts.find((E: any) => E.reasoningEffort === "low")?.reasoningEffort ?? Model.defaultReasoningEffort;
		const Instructions = snapshot_instructions(DefaultInstructions, "只使用显式提供的原创快照及历史; 没有读库工具. 按当前工作指令回答用户问题.");
		function sample(Path:string, Text:string):ContextSnapshot { return {Path,Text,SelectedText:Text,Mode:"编辑",Mapping:"源文本",Kind:"选区",LineStart:0,LineEnd:0,Heading:"",Version:"original-v1",CapturedAt:"original",Truncated:false}; }
		const A=sample("甲.md","一致收敛：任给正容差，可先选一个指标门槛，使其后的每个函数在整个区间上都满足误差限制。");
		const InputSources=[sample("另一份札记.md","矩阵加法按对应分量相加。"),sample("量词.md","逐点收敛：先固定一个点，再给定容差，这时指标门槛可以随点变化。")];
		const Pair=make_pair(A,"agent",InputSources.map(excerpt));
		const Prompt=build_prompt("找出最能对照甲段的原文，短引两处原话解释谁可以依赖谁。",Pair,null), Input=skill_input(Prompt,Skill); assert.equal(Input.length,2);
			const Thread = await Connection.request("thread/start", { cwd: Workspace, ephemeral: true, sandbox: "read-only", approvalPolicy: "never", model: Model.model }); assert.equal(Thread.thread.path, null); assert.equal(Thread.thread.ephemeral, true);
			await Connection.request("thread/inject_items", { threadId: Thread.thread.id, items: instruction_items(Instructions) });
			const Turn = await Connection.request("turn/start", { threadId: Thread.thread.id, input: Input, model: Model.model, effort: Effort, serviceTier: "default" });
			writeFileSync(join(Directory, "pair" + "-receipt.json"), JSON.stringify({ threadId: Thread.thread.id, turnId: Turn.turn.id, inferenceSubmissions: 1 }));
			let Timer: ReturnType<typeof setTimeout> | undefined;
			const Completed = Done.get(Turn.turn.id) ?? await new Promise<any>((Resolve, Reject) => { Waiting.set(Turn.turn.id, Resolve); Timer = setTimeout(() => Reject(Error("Result unknown; do not automatically resubmit")), 180000); }).finally(() => { clearTimeout(Timer); Waiting.delete(Turn.turn.id); });
			const Text = [...Texts.get(Turn.turn.id)?.values() ?? []].join("\n\n"); writeFileSync(join(Directory, "pair" + "-answer.md"), Text);
		const Pick=pair_choice(Pair.Pair!,Text);
		console.log(JSON.stringify({model:Model.model,skillVersion:SkillVersion,status:Completed.status,pick:Pick,chars:Text.length,inputItems:Input.length}));
		assert.equal(Completed.status,"completed"); assert.equal(Pick,1); assert.match(Text,/依赖|依赖于|变化|随点/);
		for(const [Id,S] of [["A",A.Text],["B2",InputSources[1].SelectedText]]) { const M=new RegExp("\\[([^\\]]+)\\]\\(#pair-"+Id+"\\)").exec(Text); assert.ok(M && S.includes(M[1])); }
	}
	finally { Connection.close(); }
}
void main().catch(E=>{console.error(E);process.exitCode=1;});
