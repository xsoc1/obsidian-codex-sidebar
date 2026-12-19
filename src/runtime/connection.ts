import type { RpcConnection } from "../rpc";
import type { ChatSession } from "../sessions";
import type { ModelInfo } from "../controls";
import { authenticate_api_key } from "../api-auth";
import { PreparationCancelled, type RuntimeStage } from "./lifecycle";

// All results belong to one process generation. Never attach a stale account,
// archived-thread result or partial model catalogue to a replacement connection.
export async function start_connection(Connection: RpcConnection, Options: {
	Version: string; Cwd: string; ApiKey?: string; Legacy: ChatSession[];
	Current(): boolean; ArchiveWarning(ErrorValue: unknown): void;
})
{
	const check = () => { if(!Options.Current()) { throw new PreparationCancelled(); } };
	const request = async (Method:string, Params:unknown) =>
	{
		check(); const Reply=await Connection.request(Method,Params); check(); return Reply;
	};
	await request("initialize",{clientInfo:{name:"obsidian_codex_sidebar",title:"Obsidian Codex Sidebar",version:Options.Version},capabilities:{experimentalApi:true}});
	Connection.send({method:"initialized",params:{}});
	if(Options.ApiKey)
	{
		await authenticate_api_key({request},Options.Cwd,Options.ApiKey);
		return "API Key";
	}
	const Account = (await request("account/read",{refreshToken:false})).account;
	if(!Account) { throw Error("本机 Codex 尚未登录. 请先在 Codex 应用或 CLI 中登录"); }
	const Legacy=Options.Legacy, Archived=new Set<string>();
	if(Legacy.length)
	{
		let Cursor: string | null = null;
		do
		{
			const Page = await request("thread/list",{archived:true,cwd:Options.Cwd,limit:100,cursor:Cursor});
			Page.data.forEach((T:{id:string})=>Archived.add(T.id));
			Cursor=Page.nextCursor??null;
		} while(Cursor && Legacy.some(S=>!Archived.has(S.LegacyThreadId!)));
	}
	for(const Session of Legacy)
	{
		if(!Session.LegacyThreadId) { continue; }
		try
		{
			if(!Archived.has(Session.LegacyThreadId)) { await request("thread/archive",{threadId:Session.LegacyThreadId}); }
			delete Session.LegacyThreadId;
		}
		catch(E) { check(); Options.ArchiveWarning(E); }
	}
	return Account.type==="chatgpt" ? "ChatGPT 登录" : Account.type==="apiKey" ? "API Key" : Account.type;
}

export async function connection_models(Connection: RpcConnection, Current:()=>boolean): Promise<ModelInfo[]>
{
	const Models:ModelInfo[]=[];
	let Cursor: string | null = null;
	do
	{
		if(!Current()) { throw new PreparationCancelled(); }
		const Page=await Connection.request("model/list",{limit:100,includeHidden:false,cursor:Cursor});
		if(!Current()) { throw new PreparationCancelled(); }
		Models.push(...Page.data); Cursor=Page.nextCursor??null;
	} while(Cursor);
	return Models;
}

export interface ConnectionFacts
{
	Stage: RuntimeStage;
	Setup: boolean; Snapshot: boolean; Connected: boolean; Connecting: boolean; FileReading?:boolean;
	ToolWarning: boolean; MissingSkill: boolean; SkillReady: boolean;
	CatalogError: boolean; HasModels: boolean; Retrying: boolean; Submitting: boolean;
}
export function connection_state(F:ConnectionFacts)
{
	const Request = F.Retrying && F.Stage==="generating" ? "模型服务重试中" :
		({ offline:"无请求",idle:"空闲",preparing:"正在准备",connecting:"连接中",generating:"正在回答",stopping:"正在停止",
			"submission-unknown":F.Submitting?"等待接收凭证":"提交待核对",recovering:"正在核对" })[F.Stage];
	if(F.Setup) { return {Tone:"muted",Label:"待配置",Tools:"选段或附图",Request}; }
	if(F.Connecting || F.Stage==="connecting") { return {Tone:"pending",Label:"连接中",Tools:"待检查",Request}; }
	if(!F.Snapshot && F.ToolWarning) { return {Tone:"error",Label:"工具缺失",Tools:"本机运行包不完整",Request}; }
	if(!F.Connected) { return {Tone:"muted",Label:"未连接",Tools:"未检查",Request}; }
	if(!F.Snapshot && F.MissingSkill) { return {Tone:"error",Label:"缺少技能",Tools:"math-writing 未就绪",Request}; }
	const Tools = F.Snapshot ? F.FileReading?"可补读本轮文件":"按所附材料回答" : F.SkillReady ? "可按需补读" : "发送时复核技能";
	if(F.CatalogError || !F.HasModels) { return {Tone:"pending",Label:"目录待查",Tools,Request}; }
	// Backend drivers are ready to send, not authenticated by a successful model/list.
	return {Tone:F.Retrying ? "pending" : "ready",Label:F.Snapshot?"已配置":"已连接",Tools,Request};
}
