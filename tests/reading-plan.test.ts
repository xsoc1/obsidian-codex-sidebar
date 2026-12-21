import {test} from "node:test";
import assert from "node:assert/strict";
import {basis_tree,reading_plan} from "../src/interactive/reading-plan";
import {interactive_output,type InteractiveSpec} from "../src/interactive/protocol";
import {suggested_conditions} from "../src/pdf/book-turn";
import {record_read} from "../src/reading-log";
import type {ChatMessage} from "../src/history";
import type {Location} from "../src/pdf/textbook";
import {math_navigation} from "../src/interactive/math-navigation";

const Edges=[{From:"定义",To:"引理"},{From:"引理",To:"定理"},{From:"定义",To:"推论"},{From:"推论",To:"定理"}];
const formula={lines:["(x+1)^2","x^2+2x+1"],moves:[{from:"(x+1)^2",to:"x^2+2x+1",rule:"展开"}]};
const Spec:InteractiveSpec={schemaVersion:1,plots:[],symbols:[],focus:[{id:"proof",title:"两种读法",
	formula,proof:{known:["P"],steps:[{goal:"Q",step:"A",result:"R",remaining:"S"}]}}]};

test("choose a reading action only when present and keep direct requests for plain text",()=>{
	assert.equal(reading_plan("把逻辑梳理一下",Spec),"proof");
	assert.equal(reading_plan("把这一步展开",Spec),"formula");
	assert.equal(reading_plan("证明用到哪些引理",Spec,Edges),"tree");
	assert.equal(reading_plan("只要文字",Spec,Edges),"plain");
	assert.equal(reading_plan("为什么",undefined),"default");
});

test("shared or cyclic dependencies cannot cause unbounded proof views",()=>{
	const Tree=basis_tree(Edges);
	assert.equal(Tree[0].Name,"定理");assert.ok(Tree.at(-1)?.Repeat);
	assert.equal(Tree.filter(T=>T.Repeat).length,1);
	assert.equal(basis_tree([{From:"A",To:"B"},{From:"B",To:"A"}]).length,0);
});

test("textbook conditions still require an exact receipt, without certifying a legacy application",()=>{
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
	assert.equal("Applications" in R,false);
	assert.equal(R.Edges.length,0);
	const Answer:ChatMessage={Id:"a",TurnId:"t",Role:"assistant",Text,CompletionStatus:"completed"};
	const L:Location={Label:"命题 1.1",Page:3,Via:"answer"};
	assert.deepEqual(suggested_conditions([User,Answer],Book,L),[Condition]);
	assert.equal(suggested_conditions([User,Answer],{...Book,Path:"另一本.pdf"},L),undefined);
	assert.equal(suggested_conditions([User,Answer],{...Book,Version:"b".repeat(64)},L),undefined);
	assert.equal(suggested_conditions([User,{...Answer,CompletionStatus:"partial"}],Book,L),undefined);
	assert.equal(suggested_conditions([User,Answer],Book,{...L,Page:4}),undefined);
});
