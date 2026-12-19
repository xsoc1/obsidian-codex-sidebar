// Reusable, original math acceptance cases. These test the host's contract
// and mathematical fixtures, never score an unobserved model or a learner.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { interactive_output, interactive_markdown } from "../src/interactive/protocol";
import { challenge } from "../src/interactive/focus";
import { sample_plot } from "../src/interactive/plot";
import { position_snapshot } from "../src/reading-position";
import { build_prompt } from "../src/prompt";
import { PdfLookup, pdf_focus } from "../src/pdf/lookup";
import { record_read, reading_summary } from "../src/reading-log";
import { cited_pages, returned_pages } from "../src/interactive/pdf-reading";
import { make_task } from "../src/edit/task";
import { parse_edit, edit_plan } from "../src/edit/protocol";
import { search_window } from "../src/edit/range";
import type { ChatMessage } from "../src/history";

function example(Name:string)
{
	const Markdown=readFileSync("examples/interactive/"+Name+".md","utf8"), Output=interactive_output(Markdown,true);
	assert.equal(Output.Status,"ready",Output.Error);
	assert.equal(interactive_output(Markdown,false).Status,"pending");
	const Body=interactive_markdown(Markdown,Output);
	assert.ok(!Body.includes("codex-ui"));
	return {Body,Spec:Output.Spec!};
}

test("Q1. A number in the margin is not the equation: look up its definition, not a passing mention",async()=>{
	const {Body}=example("transport");
	const U:ChatMessage={Id:"q1",Role:"user",Text:"这个负号怎么来的？",
		Context:position_snapshot("输运.pdf","阅读",{Page:3}),Reading:{schemaVersion:1,Mode:"local",Entries:[]},Sources:[]};
	const Prompt=build_prompt(U.Text,U.Context!);
	assert.match(Prompt,/输运\.pdf/);
	assert.ok(!Prompt.includes("u_t+3u_x=2"));
	const Lookup=new PdfLookup(pdf_focus(U)!,async()=>({
		Version:"a".repeat(64),Pages:3,check(){},image:async()=>{throw Error("text is sufficient");},
		text:async N=>N===3?"由式 (4.16) 可知…":N===2?"(4.16) "+Body+"\n\n"+example("heat").Body:"其他算例"
	}));
	try
	{
		const Search=await Lookup.run({action:"search",query:"4.16"},false,()=>true);
		assert.deepEqual(Search.Entry.Hits,[3,2]);assert.deepEqual(Search.Refs.map(R=>R.Truncated),[false,true]);
		const Read=await Lookup.run({action:"read",page:2},false,()=>true);
		assert.ok(Read.Result.contentItems[0].type==="inputText" && Read.Result.contentItems[0].text.includes("u_t+3u_x=2"));
		record_read(U,Search.Entry,Search.Version);record_read(U,Read.Entry,Read.Version);
		U.Sources=[Search.Refs[0],...Read.Refs];
		const Links=returned_pages(U,U.Sources);
		assert.equal(Links.get(2)?.Truncated,false);assert.equal(Links.get(3)?.Truncated,false);
		assert.equal(Links.has(1),false);
		assert.doesNotMatch(JSON.stringify(U.Reading),/4\.16|输运|方程/);
	}
	finally { Lookup.close(); }
});

test("Q2. Along X(s) = x + 3(s-t), the ordinary derivative is 2, including negative starting points",()=>{
	const {Body,Spec}=example("transport");
	const Focus=Spec.focus![0];
	assert.ok(Body.includes(Focus.at!));
	assert.equal(Focus.formula?.moves.at(-1)?.substitutions?.[0].actual,"x-3t");
	assert.ok(Body.includes("u(x-3t,0)+2t=(x-3t)^2+2t"));
	const u=(x:number,t:number)=>(x-3*t)**2+2*t;
	for(const x of [-3,0,4])for(const t of [0,0.5,2])
	{
		const v=(s:number)=>u(x+3*(s-t),s);
		assert.equal(v(t),u(x,t));assert.equal(v(0),u(x-3*t,0));assert.equal(v(t)-v(0),2*t);
		assert.equal(v(t)-v(t/2),t);assert.equal(u(x,0),x*x);
	}
});

test("Q3. Heat flow: changing time varies amplitude while preserving both endpoints",()=>{
	const {Body,Spec}=example("heat"), Plot=Spec.plots[0];
	assert.ok(Body.includes("u_t=u_{xx}"));assert.equal(Plot.parameters[0].min,0);
	for(const t of [0,0.3,2,5])
	{
		const A=sample_plot(Plot,{t},257);
		assert.equal(A[0].y,0);assert.ok(Math.abs(A.at(-1)!.y!)<1e-12);
		assert.ok(Math.abs(A[128].y!-Math.exp(-t))<1e-12);
	}
});

test("Q4. A bracket is not its adjoint operator; displayed quotations and the commutator agree",()=>{
	const {Body,Spec}=example("lie");
	assert.equal(Spec.symbols.length,2);
	for(const S of Spec.symbols) { assert.equal(Body.split(S.quote!).length,2); }
	const H=[1,0,0,-1],E=[0,1,0,0];
	const product=(A:number[],B:number[])=>A.map((_,i)=>{
		const r=(i>>1)*2,c=i%2;return A[r]*B[c]+A[r+1]*B[2+c];
	});
	const HE=product(H,E), EH=product(E,H);
	assert.deepEqual(HE.map((a,i)=>a-EH[i]),[0,2,0,0]);assert.ok(Body.includes("[H,E]=2E"));
});

test("Q5. A counterexample depends on the proposed uniform index; N cannot be chosen after x",()=>{
	const {Spec}=example("focus");
	const F=Spec.focus!.find(F=>F.game==="powers-open")!;
	for(const N of [1,17,1000000])
	{
		const X=0.75**(1/N), Response=challenge(F.game!,N);
		assert.ok(X>=0&&X<1&&X**N>0.5);assert.ok(Response.Reply.includes("n="+N+"$"));assert.equal(Response.Pass,false);
	}
});

test("Q6. Repair one sign in the selected proof without touching its question or a different solution",()=>{
	const Item="由 $X(t)=x$ 及 $X'=3$，得 $X(0)=x+3t$。";
	const Fixed=Item.replace("+3t","-3t");
	const Header="题目：沿特征线证明给出的表示公式。", Tail="第二解：换元。";
	const Before=Header+"\n\n"+Item+"\n\n"+Tail;
	const From=Before.indexOf(Item), Focus={From,To:From+Item.length};
	const Task=make_task("edit",null,"只修第一解的符号，保留原思路。","complete-answer");
	Task.EditMode="ai";
	Task.Target={Path:"练习.md",Before,Version:"a".repeat(64),BlockId:null,Operation:"replace-range",Role:"note",Range:search_window(Before,Focus)};
	const Output=parse_edit(JSON.stringify({schemaVersion:1,kind:"note-edit",status:"proposal",original:Item,markdown:Fixed,rationale:"从终点逆推。"}));
	const Plan=edit_plan(Task,Output)!;
	assert.equal(Plan.State,"preview");assert.equal(Plan.After,Header+"\n\n"+Fixed+"\n\n"+Tail);
	assert.equal(Task.Target.Before,Before);
	assert.throws(()=>edit_plan({...Task,Role:"teacher-problem"},Output));
});

test("Q7. Neither an unsent location nor a blank page can authorize a citation",()=>{
	const U:ChatMessage={Id:"q7",Role:"user",Text:"请解释。",Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
	assert.equal(reading_summary(U.Reading!,true),"未请求补读 PDF");
	record_read(U,{Kind:"pdf-text",Page:7,Outcome:"empty"},"a".repeat(64));
	assert.match(reading_summary(U.Reading!,true),/第 7 页.*无文字层/);
	const Ref={Id:"r",Kind:"pdf",Host:"desktop-read",Purpose:"read",Path:"A.pdf",PathExact:true,Page:7,
		Mapping:"PDF页图",ImageKind:"page",Truncated:false,CapturedAt:new Date().toISOString(),VersionKind:"pdf-bytes",Version:"a".repeat(64)} as const;
	U.Sources=[Ref];
	assert.equal(returned_pages(U,U.Sources).size,0);
	record_read(U,{Kind:"pdf-image",Page:7,Outcome:"returned"});
	assert.equal(returned_pages(U,U.Sources).size,1);
	assert.equal(returned_pages(U,[...U.Sources,{...U.Sources[0],Path:"B.pdf"}]).size,0);
	assert.equal(returned_pages(U,[{...U.Sources[0],Version:"b".repeat(64)}]).size,0);
	assert.equal(returned_pages({...U,Sources:[]},U.Sources).size,0);
});

test("Q8. A range links only the continuous pages actually returned, in reading order",()=>{
	const U:ChatMessage={Id:"q8",Role:"user",Text:"这里的值怎么算出来的？",Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
	const Version="b".repeat(64);
	U.Sources=[4,3,2,1].map(Page=>({Id:"r-"+Page,Kind:"pdf",Host:"desktop-read",Purpose:"read",Path:"scan.pdf",PathExact:true,Page,
		Mapping:"PDF页图",ImageKind:"page",Truncated:false,CapturedAt:"2026-01-01T00:00:00Z",VersionKind:"pdf-bytes",Version}));
	for(const Page of [4,3,1]) { record_read(U,{Kind:"pdf-image",Page,Outcome:"returned"},Version); }
	const Incomplete=returned_pages(U,U.Sources);
	assert.deepEqual(cited_pages(Incomplete,1,3),[]);
	record_read(U,{Kind:"pdf-image",Page:2,Outcome:"returned"},Version);
	const Pages=returned_pages(U,U.Sources);
	assert.deepEqual(cited_pages(Pages,1,3).map(R=>R.Page),[1,2,3]);
	assert.deepEqual(cited_pages(Pages,4).map(R=>R.Page),[4]);
	for(const [Start,End] of [[2,5],[3,1],[0,1],[1,99999],[1,2.5]]) { assert.deepEqual(cited_pages(Pages,Start,End),[]); }
});
