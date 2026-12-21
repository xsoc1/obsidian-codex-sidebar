import {test} from "node:test";
import assert from "node:assert/strict";
import {math_navigation} from "../src/interactive/math-navigation";
import {interactive_output} from "../src/interactive/protocol";
import {record_read} from "../src/reading-log";
import {message_index} from "../src/pdf/book-turn";
import type {ChatMessage} from "../src/history";

const Book={Path:"空间.pdf",Version:"a".repeat(64),Scope:"test",Pages:8};
const U:ChatMessage={Id:"q",TurnId:"t",Role:"user",Text:"这样用行吗？",Sources:[],Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
for(const Page of [1,2,3]){
	record_read(U,{Kind:"pdf-image",Page,Outcome:"returned"},Book.Version);
	U.Sources!.push({Kind:"pdf",Id:"p"+Page,Host:"desktop-read",Purpose:"read",Page,Path:Book.Path,PathExact:true,
		VersionKind:"pdf-bytes",Version:Book.Version,ImageKind:"page",CapturedAt:"now",Truncated:false});
}
const needs=["非空度量空间","空间完备","映射为自映射","0≤k<1"];
const facts=["集合含原点","闭区间按实数距离完备","像落在原区间","k=1/2"];
const items=needs.map((condition,i)=>({condition,status:"met",fact:facts[i],by:"e"}));
function answer(checks:unknown,requires=needs,A="压缩映射原理"){
	const math={nodes:[{id:"t",label:"定理 2.4",page:1,aliases:[A],requires},
		{id:"e",label:"例 3.1",page:2},{id:"s",label:"引理 1.1",page:3}],
		edges:[{from:"t",to:"e",kind:"application",checks}]};
	return "由定理 2.4（PDF 第 1 页）得到例 3.1（PDF 第 2 页）。\n依据：定理 2.4（PDF 第 1 页） → 例 3.1（PDF 第 2 页）\n\n~~~codex-ui\n"+
		JSON.stringify({schemaVersion:1,plots:[],symbols:[],math})+"\n~~~";
}
const result=(Text:string)=>math_navigation(Text,U,U.Sources!);
const index=(Text:string)=>message_index(U,{Id:"a",TurnId:"t",Role:"assistant",CompletionStatus:"completed",Text},Book);
test("old checklists preserve original answers and source links without producing a verdict or unconditional edge",()=>{
	for(const checks of [items,items.slice(0,3),[],...["failed","unknown","missing"].map(status=>[{...items[0],status}])]){
		const Text=answer(checks),M=result(Text);
		assert.equal(interactive_output(Text,true).Status,"ready");
		assert.equal("Applications" in M,false);
		assert.equal(M.Edges.length,0);
		assert.equal(M.Chains.length,0);
		assert.equal(M.Links.size,2);
		assert.deepEqual(index(Text).Links,[]);
	}
});

test("ordinary sourced uses remain navigable with textbook metadata but without a checklist",()=>{
	const Text=answer(undefined),M=result(Text);
	assert.equal(M.Links.size,2);
	assert.equal(M.Edges.length,1);
	assert.deepEqual(index(Text).Links,[{From:"定理 2.4@1",To:"例 3.1@2",Kind:"application"}]);
	assert.doesNotMatch(JSON.stringify(index(Text)),/集合含原点|k=1\/2|非空/);
	assert.equal(math_navigation(Text,U,[]).Edges.length,0);
	assert.equal(math_navigation(Text,U,U.Sources!.filter(S=>S.Page!==2)).Edges.length,0);
});

test("legacy conditional cases are not joined into a new dependency",()=>{
	const Original=answer(items);
	const [Body,Raw]=Original.split("~~~codex-ui\n");
	const Data=JSON.parse(Raw.split("\n~~~")[0]);
	const A=Data.math.edges[0];
	A.reason="0<η<1/15 时，可用原理";
	const B=structuredClone(A);
	B.reason="η=1/15 时不能用";B.checks[3].fact="k=1";B.checks[3].status="failed";
	Data.math.edges.push(B);
	const text=()=>Body+"~~~codex-ui\n"+JSON.stringify(Data)+"\n~~~";
	const G=result(text());
	assert.equal(G.Links.size,2);
	assert.equal(G.Edges.length,0);
	assert.equal(G.Chains.length,0);
	assert.deepEqual(index(text()).Links,[]);
	B.reason=A.reason;
	assert.equal(interactive_output(text(),true).Status,"invalid");
	B.reason="另一情形";delete B.checks;
	assert.equal(interactive_output(text(),true).Status,"invalid");
});
test("unsafe check payloads do not activate controls",()=>{
	for(const Fields of [{status:"approved"},{by:"wrong"},{path:"a.pdf"},{fact:"<script>1</script>"},{condition:"[ ](javascript:run)"}]){
		const T=answer([{...items[0],...Fields}]);
		assert.equal(interactive_output(T,true).Status,"invalid");
		assert.equal(result(T).Edges.length,0);
	}
	assert.equal(interactive_output(answer([items[1],items[1]]),true).Status,"invalid");
	assert.equal(interactive_output(answer(items),false).Status,"pending");
});
