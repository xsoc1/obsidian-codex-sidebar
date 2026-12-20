import {test} from "node:test";
import assert from "node:assert/strict";
import {math_navigation} from "../src/interactive/math-navigation";
import {interactive_output} from "../src/interactive/protocol";
import {record_read} from "../src/reading-log";
import {scalar_check} from "../src/interactive/assumptions";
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
test("scalar guard handles strict endpoints, sign and exact rationals without guessing a formula",()=>{
	for(const [C,F] of [["0≤k<1","k=1"],["t>=0","t=-13/15"],["k<0.2","k=1/5"],["a₀≥0","a₀=N/D=-13/15<0"],
		["a\\ne 0","a=0"],["0 < x","x=-0.2"],["$0\\le k<1$","$k=\\frac{5}{4}$"],["a_{0}\\geqslant 0","a_0=-\\frac{13}{15}"]]){
		assert.equal(scalar_check(C,F),"conflict",C);
	}
	for(const [C,F] of [["0≤k<1","k=0"],["t>=0","t=13/15"],["x<1/3","x=0.333333333333"]]){
		assert.equal(scalar_check(C,F),"consistent",C);
	}
	for(const [C,F] of [["k<1","K=1"],["x>0","x=1/0"],["x>0","x=f(3)"],["x<1","x≈1"],["x<1","x=1;alert(0)"]]){
		assert.equal(scalar_check(C,F),undefined);
	}
});

test("a contradicted, missing or unsupported use cannot reappear via prose or historical indexing",()=>{
	for(const Last of [
		{...items[3],fact:"k=1"}, {...items[3],by:"s"}, {...items[3],by:"t"},
		{...items[3],status:"unknown"},{...items[3],status:"missing"},{...items[3],status:"failed"},
		{...items[3],fact:undefined}, {...items[3],condition:"0≤k≤1"}
	]){
		const Text=answer([...items.slice(0,3),Last]),M=result(Text);
		assert.equal(M.Applications[0].Blocked,true);
		assert.equal(M.Edges.length,0);
		assert.equal(M.Chains.length,0);
		assert.equal(M.Links.size,2);
		assert.deepEqual(index(Text).Links,[]);
	}
	const C=result(answer([...items.slice(0,3),{...items[3],fact:"k=1"}])).Applications[0];
	assert.equal(C.Rows.at(-1)?.State,"conflict");
	const Omitted=result(answer(items.slice(0,3))).Applications[0];
	assert.equal(Omitted.Rows.at(-1)?.State,"missing");
});

test("a check is specific to a single application and trusted endpoints; stored edge does not keep evidence or mark it proven",()=>{
	const Text=answer(items),M=result(Text);
	assert.equal(M.Applications[0].Blocked,false);
	assert.ok(M.Applications[0].Rows.every(X=>X.State==="cited"&&X.Source?.Ref.Page===2));
	assert.equal(M.Edges.length,1);
	assert.deepEqual(index(Text).Links,[{From:"定理 2.4@1",To:"例 3.1@2",Kind:"application"}]);
	assert.doesNotMatch(JSON.stringify(index(Text)),/集合含原点|k=1\/2|非空/);
	const None=math_navigation(Text,U,[]);
	assert.equal(None.Applications[0].Blocked,true);assert.equal(None.Edges.length,0);
	const Page=math_navigation(Text,U,U.Sources!.filter(S=>S.Page!==2));
	assert.equal(Page.Applications[0].Rows[0].State,"unlocated");
});

test("two step-size regimes are checked separately and neither becomes an unconditional dependency",()=>{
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
	assert.equal(G.Applications.length,2);
	assert.equal(G.Applications[0].Blocked,false);
	assert.equal(G.Applications[1].Blocked,true);
	assert.equal(G.Applications[1].Rows[3].State,"conflict");
	assert.equal(G.Edges.length,0);
	assert.equal(G.Chains.length,0);
	assert.deepEqual(index(text()).Links,[]);
	B.reason=A.reason;
	assert.equal(interactive_output(text(),true).Status,"invalid");
	B.reason="另一情形";delete B.checks;
	assert.equal(interactive_output(text(),true).Status,"invalid");
});
test("usual hypotheses missing from a model's inventory are cautions, not an inferred counterexample",()=>{
	const cases=[
		["压缩映射原理","空间完备","映回自身"],
		["压缩映射原理","压缩常数 k≤1","小于 1"],
		["控制收敛定理","几乎处处收敛","可积函数"],
		["控制收敛定理","同一个可积函数几乎处处控制","函数列可测"],
		["开映射定理","有界线性算子","满射"],
		["闭子空间正交投影定理","闭子空间","Hilbert"]
	];
	for(const [Name,Condition,Expected] of cases){
		const R=result(answer([{...items[0],condition:Condition}],[Condition],Name)).Applications[0];
		assert.equal(R.Blocked,true,Name);
		assert.ok(R.Rows.some(C=>C.State==="reminder"&&C.Condition.includes(Expected)),Name);
	}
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

test("two premises must really imply the bound, even if the model reported met and cited a page",()=>{
	const use=(fact:string)=>{
		const T=answer([{condition:"x+y<5",fact,by:"e",status:"met"}],["x+y<5"],"界的估计");
		return {Text:T,Report:result(T).Applications[0]};
	};
	const Bad=use("x≤2;y≤3"),Good=use("x≤2;y<3");
	assert.equal(Bad.Report.Rows[0].State,"gap");
	assert.match(Bad.Report.Rows[0].Local!.Reason,/反例/);
	assert.deepEqual(index(Bad.Text).Links,[]);
	assert.equal(Good.Report.Rows[0].Local?.State,"consistent");
	assert.equal(Good.Report.Blocked,false);
	assert.equal(index(Good.Text).Links?.length,1);
});
