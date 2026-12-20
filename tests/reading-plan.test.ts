import {test} from "node:test";
import assert from "node:assert/strict";
import {basis_tree,check_move,reading_plan} from "../src/interactive/reading-plan";
import {interactive_output,type InteractiveSpec} from "../src/interactive/protocol";
import {suggested_conditions} from "../src/pdf/book-turn";
import {record_read} from "../src/reading-log";
import type {ChatMessage} from "../src/history";
import type {Location} from "../src/pdf/textbook";
import {math_navigation} from "../src/interactive/math-navigation";
import {requested_check} from "../src/interactive/reader-step";
import {readFileSync} from "node:fs";

const Edges=[{From:"定义",To:"引理"},{From:"引理",To:"定理"},{From:"定义",To:"推论"},{From:"推论",To:"定理"}];
const formula={lines:["(x+1)^2","x^2+2x+1"],moves:[{from:"(x+1)^2",to:"x^2+2x+1",rule:"展开"}]};
const Spec:InteractiveSpec={schemaVersion:1,plots:[],symbols:[],focus:[{id:"proof",title:"两种读法",
	formula,proof:{known:["P"],steps:[{goal:"Q",step:"A",result:"R",remaining:"S"}]}}]};

test("check the supplied inference, independently of any answer payload; ordinary questions stay quiet",()=>{
	const check=(Text:string)=>requested_check({Id:"q",Role:"user",Text});
	assert.equal(check("若 x=3，则 x²=6"),undefined);
	assert.equal(check("检查 x=2"),undefined);
	assert.equal(check("请检查：若 $x=3$，则 $x^2=6$")?.Result.State,"conflict");
	assert.equal(check("请核对：若 t=1，则 t>0。但我还假定 t<0"),undefined);
	assert.equal(check("给定 α=1/2，能否推出 0≤α<1？"),undefined);
	assert.equal(check("已知 k=1，故 0≤k<1 成立吗？")?.Result.State,"conflict");
	const Rows=readFileSync("tests/fixtures/inferences-380.tsv","utf8").trimEnd().split(/\r?\n/).slice(1);
	assert.equal(Rows.length,112);
	for(const Row of Rows)
	{
		const [Group,Title,X,Bad,Good]=Row.split("\t");
		const apply=(S:string)=>{
			const [Goal,Fact]=Group==="条件"||Group==="缺口"?[X,S]:[S,X];
			return check(Fact?"核对：已知 $"+Fact+"$，故 $"+Goal+"$":"核对恒等式：$"+Goal+"$")?.Result;
		};
		assert.equal(apply(Bad)?.State,Group==="缺口"?"gap":"conflict",Title);
		if(Group==="缺口" || Group==="条件"&&X===Good) { assert.equal(apply(Good),undefined,Title); }
		else { assert.equal(apply(Good)?.State,"consistent",Title); }
	}
});

test("choose a reading action only when present and keep direct requests for plain text",()=>{
	assert.equal(reading_plan("把逻辑梳理一下",Spec),"proof");
	assert.equal(reading_plan("把这一步展开",Spec),"formula");
	assert.equal(reading_plan("证明用到哪些引理",Spec,[],Edges),"tree");
	const Uses=[{Rule:"规则",Use:"例",Rows:[{Condition:"k<1",State:"conflict" as const}],Blocked:true}];
	assert.equal(reading_plan("比较这两步",Spec,Uses,Edges),"conditions");
	assert.equal(reading_plan("只要文字",Spec,Uses,Edges),"plain");
	assert.equal(reading_plan("为什么",undefined),"default");
	assert.equal(check_move(formula,0)?.Result.State,"consistent");
	assert.equal(check_move({...formula,lines:["(x+y)^2","x^2+y^2"]},0)?.Result.State,"conflict");
	assert.equal(check_move({...formula,lines:["AB","BA"]},0),undefined);
	assert.equal(check_move({...formula,lines:["u=v","u+1=v+1"]},0),undefined);
});

test("shared or cyclic dependencies cannot cause unbounded proof views",()=>{
	const Tree=basis_tree(Edges);
	assert.equal(Tree[0].Name,"定理");assert.ok(Tree.at(-1)?.Repeat);
	assert.equal(Tree.filter(T=>T.Repeat).length,1);
	assert.equal(basis_tree([{From:"A",To:"B"},{From:"B",To:"A"}]).length,0);
});

test("condition import requires a completed receipt for this book, page and version, and a model label cannot override an endpoint",()=>{
	const Book={Path:"本书.pdf",Version:"a".repeat(64),Scope:"desk",Pages:9};
	const User:ChatMessage={Id:"q",TurnId:"t",Role:"user",Text:"成立吗",Sources:[],Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
	for(const Page of [3,5]){
		record_read(User,{Kind:"pdf-image",Page,Outcome:"returned"},Book.Version);
		User.Sources!.push({Kind:"pdf",Id:"p"+Page,Host:"desktop-read",Purpose:"read",Page,Path:Book.Path,PathExact:true,
			VersionKind:"pdf-bytes",Version:Book.Version,ImageKind:"page",CapturedAt:"now",Truncated:false});
	}
	const Condition="0≤k<1";
	const math={nodes:[{id:"t",label:"命题 1.1",page:3,requires:[Condition]},{id:"e",label:"例 2.1",page:5}],
		edges:[{from:"t",to:"e",kind:"application",checks:[{condition:Condition,fact:"k=|1-2|（临界值）",by:"e",status:"met"}]}]};
	const Text="命题 1.1（PDF 第 3 页）用于例 2.1（PDF 第 5 页）。\n\n~~~codex-ui\n"+
		JSON.stringify({schemaVersion:1,plots:[],symbols:[],math})+"\n~~~";
	const R=math_navigation(Text,User,User.Sources!,interactive_output(Text,true));
	assert.equal(R.Applications[0].Rows[0].State,"conflict");
	assert.equal(R.Edges.length,0);
	const Answer:ChatMessage={Id:"a",TurnId:"t",Role:"assistant",Text,CompletionStatus:"completed"};
	const L:Location={Label:"命题 1.1",Page:3,Via:"answer"};
	assert.deepEqual(suggested_conditions([User,Answer],Book,L),[Condition]);
	assert.equal(suggested_conditions([User,Answer],{...Book,Path:"另一本.pdf"},L),undefined);
	assert.equal(suggested_conditions([User,Answer],{...Book,Version:"b".repeat(64)},L),undefined);
	assert.equal(suggested_conditions([User,{...Answer,CompletionStatus:"partial"}],Book,L),undefined);
	assert.equal(suggested_conditions([User,Answer],Book,{...L,Page:4}),undefined);
});
