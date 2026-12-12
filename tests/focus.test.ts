import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { challenge, marked_line, validate_focus } from "../src/interactive/focus";
import { interactive_output, interactive_markdown, validate_interactive } from "../src/interactive/protocol";
import { locate_symbol } from "../src/interactive/symbols";
import { proof_source } from "../src/interactive/proof-basis";
import { ReadEvidence } from "../src/interactive/read-evidence";
import { recheck_read } from "../src/interactive/reading-link";
import { locate_source, tool_read_reference, answer_sources } from "../src/sources";
import { version_of } from "../src/edit/document";
import { position_snapshot } from "../src/reading-position";
import { InteractiveRules, V210InteractiveRules } from "../src/interactive/rules";
import { DefaultInstructions, editing_instructions, migrate_instructions } from "../src/prompt";

const Example = readFileSync("examples/interactive/focus.md","utf8");
const Item = { id:"here", title:"正在解释", quote:"原句" };
const Path = "练习/距离.md";
const Position = position_snapshot(Path,"阅读",{Line:2});
const quote = (Q: string) => "完整回答\n\n```codex-ui\n" + JSON.stringify({schemaVersion:1,plots:[],symbols:[],focus:[{...Item,quote:Q}]}) + "\n```";
const symbol = (Q: string) => ({ id:"x", symbol:"x", meaning:"解释", quote:Q });

test("focus: authored answer stays readable without controls; partial results never mount", () =>
{
	const Output = interactive_output(Example,true);
	assert.equal(Output.Status,"ready",Output.Error);
	const [F,P,G] = Output.Spec!.focus!;
	assert.equal(F.formula!.moves[1].substitutions![1].actual,"Tu");
	assert.equal(P.proof!.steps.length,3);
	assert.equal(P.condition!.verdict,"counterexample");
	assert.equal(G.game,"powers-open");
	const Text = interactive_markdown(Example,Output);
	assert.match(Text,/唯一可能的不动点/); assert.doesNotMatch(Text,/codex-ui|powers-open/);
	assert.equal(interactive_output(Example,false).Status,"pending");
	assert.equal(interactive_output(Example.slice(0,Example.lastIndexOf("```")),true).Status,"invalid");
	assert.throws(()=>validate_interactive({...Output.Spec,focus:[Item,Item]}));
});

test("focus: bounded data only, no navigation targets, raw HTML or commands", () =>
{
	for(const V of [{path:"other.md"},{game:"eval"},{title:"<script>x</script>"},{title:"[[note]]"},{title:"$\\href{file:a}{z}$"},
		{proof:{known:["ok"],steps:[{goal:"a",step:"b",result:"c",remaining:"d",shell:"x"}]}},
		{proof:{known:["a"],steps:[]}},{quote:"x".repeat(513)}, {quote:""}])
	{ assert.throws(()=>validate_focus({...Item,...V})); }
	assert.throws(()=>validate_focus({id:"x",title:"empty"}));
	const C=interactive_output(Example,true).Spec!.focus![1].condition!;
	for(const verdict of ["counterexample","gap","survives"])
	{ assert.equal(validate_focus({...Item,condition:{...C,verdict}}).condition?.verdict,verdict); }
	assert.throws(()=>validate_focus({...Item,condition:{...C,verdict:"proven"}}));
});

test("formula: adjacent lines and highlight spans are literal; no guessing across duplicate terms", () =>
{
	const M = {from:"a",to:"b",rule:"代入"};
	for(const F of [{lines:["a","b"],moves:[]},{lines:["a","c"],moves:[M]},{lines:["a{","b"],moves:[M]},{lines:["a","b"],moves:[M,M]}])
	{ assert.throws(()=>validate_focus({...Item,formula:F})); }
	assert.equal(marked_line("x+y","x"),"\\boxed{x}+y");
	assert.equal(marked_line("x+x","x"),"x+x");
	assert.equal(marked_line("\\exp(t)","x"),"\\exp(t)");
});

test("quantifier games: strict inequalities, choices at the boundary and witnesses depending on the reader", () =>
{
	for(const N of [1,2,53,1000000])
	{
		const R = challenge("powers-open",N);
		assert.equal(R.Pass,false); assert.ok(R.Reply.includes("1/"+N));
		const X = Math.pow(0.75,1/N); assert.ok(X<1 && X**N>0.5);
		assert.ok(challenge("rational-ray",N).Reply.includes("n=x="+N));
	}
	assert.equal(challenge("linear-limit",0.5).Pass,true);
	assert.equal(challenge("linear-limit",0.50000001).Pass,false);
	for(const N of [0,0.1,NaN,Infinity,-1,1000001]) { assert.throws(()=>challenge("powers-open",N)); }
});

test("2.1 managed instructions update exactly once and preserve personal preamble", () =>
{
	const Old = DefaultInstructions.replace(InteractiveRules, V210InteractiveRules);
	assert.notEqual(Old,DefaultInstructions); assert.equal(migrate_instructions(Old),DefaultInstructions);
	const Custom = editing_instructions("原有风格").replace(InteractiveRules,V210InteractiveRules);
	assert.equal(editing_instructions(Custom),editing_instructions("原有风格"));
	assert.equal(editing_instructions(editing_instructions(Custom)),editing_instructions(Custom));
	assert.equal(migrate_instructions("个人规则"),"个人规则");
});

async function page(Text:string, From=0, To=Text.length)
{
	const Payload = {version:await version_of(Text),text:Text.slice(From,To),offset:From,total_chars:Text.length,truncated:To<Text.length};
	const Result = {success:true,contentItems:[{type:"inputText",text:JSON.stringify(Payload)}]};
	const Ref = tool_read_reference({command:"read",params:{path:Path}},Result,"desktop-read")!;
	return {Result,Ref};
}
function app(Text:string)
{
	return {vault:{getFileByPath:(P:string)=>P===Path?{extension:"md",stat:{size:Text.length}}:null,cachedRead:async()=>Text}} as any;
}

test("provenance: offsets 30 and 600, persistence, tool-only proof basis and version-aware navigation",async()=>
{
	for(const Start of [30,600])
	{
		const Q="设 $X$ 是完备空间。", Text="例\n"+"前".repeat(Start-2)+Q+"\n"+"后".repeat(200);
		const {Ref,Result}=await page(Text), Pages=new ReadEvidence();
		Pages.remember("thread","turn",Ref,Result);
		const Refs=Pages.quotes("thread","turn",quote(Q));
		assert.equal(Refs.length,1); assert.equal(Refs[0].Anchor,Q);
		const A={Id:"a",Role:"assistant" as const,TurnId:"t",Sources:JSON.parse(JSON.stringify([Ref,...Refs]))};
		const Sources=answer_sources([A],A);
		assert.equal(locate_symbol(symbol(Q),[Position],Sources).Source!.Range!.From,Start);
		const Hit=proof_source(Q,Position,Sources)!;
		assert.equal(Hit.Anchor,Q); assert.equal(Hit.Range!.From,Start);
		assert.equal((await locate_source(app(Text),Hit)).Line,1);
		assert.notEqual((await locate_source(app(Text+"变动"),Hit)).Status,"exact");
		assert.equal(proof_source(Q,{...Position, Path:"别处.md"},Sources),undefined);
		assert.deepEqual(Pages.quotes("other","turn",quote(Q)),[]);
		assert.deepEqual(Pages.quotes("thread","other",quote(Q)),[]);
		assert.deepEqual(Pages.quotes("thread","turn",quote(Q).slice(0,-3)),[]);
		Pages.forget("thread","turn"); assert.deepEqual(Pages.quotes("thread","turn",quote(Q)),[]);
	}
});

test("overlapping reads count once; repeated sentences, filename-only reads, sibling drivers and guessed quotes cannot resolve",async()=>
{
	const Q="仅此一句", Text="新".repeat(620)+Q+"末".repeat(200)+Q;
	const Pages=new ReadEvidence();
	for(const [A,B] of [[0,730],[400,800]])
	{
		const {Ref,Result}=await page(Text,A,B);
		Pages.remember("t","a",Ref,Result);
		Pages.remember("t","b",{...Ref,PathExact:false},Result);
	}
	assert.equal(Pages.quotes("t","a",quote(Q)).length,1);
	assert.deepEqual(Pages.quotes("t","b",quote(Q)),[]);
	assert.deepEqual(Pages.quotes("t","a",quote("没读过")),[]);
	assert.deepEqual(new ReadEvidence().quotes("t","a",quote(Q)),[]);
	const {Ref,Result}=await page(Text);
	Pages.remember("t","a",Ref,Result);
	const Both=Pages.quotes("t","a",quote(Q));
	assert.equal(Both.length,2); assert.equal(locate_symbol(symbol(Q),[],Both).Status,"ambiguous");
	assert.equal(proof_source(Q,Position,Both),undefined);
	assert.equal(locate_symbol(symbol("新"),[],[Ref]).Status,"unverified");
});

test("older bridge: exact range and CLI version, including line ending, are required for explicit recheck",async()=>
{
	const Text="起".repeat(600)+"关键条件"+"末".repeat(70), {Ref}=await page(Text+"\r\n");
	const R={...Ref,Host:"windows-copy" as const};
	assert.equal((await recheck_read(app(Text),[R],Path,"关键条件"))?.Range?.From,600);
	assert.equal(await recheck_read(app(Text.replace("末","变")),[R],Path,"关键条件"),undefined);
	const Unsaved=app(Text);
	Unsaved.workspace={getLeavesOfType:()=>[{view:{file:{path:Path},getViewData:()=>Text+"编辑中"}}]};
	assert.equal(await recheck_read(Unsaved,[R],Path,"关键条件"),undefined);
	assert.equal(await recheck_read(app(Text),[R],Path,"末"),undefined);
	assert.equal(await recheck_read(app(Text),[R],Path,"不在范围"),undefined);
	assert.equal(await recheck_read(app(Text),[{...R,Range:{...R.Range!,To:590}}],Path,"关键条件"),undefined);
});
