import assert from "node:assert/strict";
import { test } from "node:test";
import { as_snapshot, excerpt, make_pair, pair_choice, validate_pair, without_candidate_file } from "../src/paired-reading";
import { reading_candidates } from "../src/paired-candidates";
import { build_prompt, type ContextSnapshot } from "../src/prompt";
import { answer_sources } from "../src/sources";
import { condition_selection, explanation_question } from "../src/explanation-actions";

const snap=(Path:string, Text:string, LineStart=2):ContextSnapshot=>({Path,Text:"背景："+Text,SelectedText:Text,Mode:"编辑",Kind:"选区",Mapping:"源文本",Version:"original",CapturedAt:"2026-12-05",Heading:"量词",LineStart,LineEnd:LineStart,Truncated:false,Selection:{From:20*LineStart,To:20*LineStart+Text.length}});
const A=snap("讲义/甲.md","先给定点 $x$"), B=snap(A.Path,"对所有点统一选择",5);

test("two exact and immutable selections, not their surroundings; block mapping retains displayed text",()=>{
 const P=make_pair(A,"manual",[excerpt(B)]); const Prompt=build_prompt("比较阈值",P,null);
 assert.match(Prompt,/先给定点/); assert.match(Prompt,/对所有点统一选择/); assert.doesNotMatch(Prompt,/背景：/);
 assert.deepEqual(as_snapshot(excerpt(B)).Selection,B.Selection);
 const Block={...B,Mapping:"源块" as const}; assert.equal(excerpt(Block).Display,B.SelectedText); assert.equal(excerpt(Block).Text,B.Text);
 assert.throws(()=>make_pair(A,"manual",[excerpt(A)])); assert.throws(()=>make_pair(A,"manual",[{...excerpt(B),Version:"changed"}]));
 assert.throws(()=>excerpt({...A,Truncated:true})); assert.throws(()=>excerpt({...Block,ContextTruncated:true}));
 assert.throws(()=>build_prompt("hi",make_pair(A,"pin"),null)); assert.throws(()=>validate_pair({...P,Pair:{...P.Pair!,Items:[{...excerpt(B),Path:"../A.md"}]}}));
});
test("the model selects a bounded cross-file passage or abstains; unknown, duplicate and unfinished markers do not grant provenance",()=>{
 const C=snap("丙.md","任取矩阵"), D=snap("丁.md","这个指标依赖点"); const P=make_pair(A,"agent",[excerpt(C),excerpt(D)]);
 const Msg={Id:"u",Role:"user",TurnId:"t",Context:P}, Reply={Id:"a",Role:"assistant",TurnId:"t",CompletionStatus:"completed",Text:"不同。\n对读来源：B2"};
 assert.deepEqual(answer_sources([Msg],Reply).map(R=>R.Path),[A.Path,D.Path]);
 assert.deepEqual(answer_sources([Msg],{...Reply,CompletionStatus:"partial"}).map(R=>R.Path),[A.Path]);
 assert.equal(pair_choice(P.Pair!,"对读来源：无"),"none");
 for(const Bad of ["对读来源：B4","对读来源：B1\n对读来源：B2","对读来源：B2\n其他文字","~~~text\n对读来源：B2","对读来源：../../other"]) {assert.equal(pair_choice(P.Pair!,Bad),null);}
 assert.throws(()=>make_pair(A,"agent",[excerpt(B)])); assert.throws(()=>make_pair(A,"agent",[C,D,C,D].map((S,I)=>({...excerpt(S),Path:I+".md"}))));
});
test("host shortlists links and nearby Markdown only; honours open editor, provenance and candidate bounds",async()=>{
 const F=(path:string,size=200)=>({path,extension:path.split(".").at(-1),basename:path.split("/").at(-1)!,stat:{size}});
 const root=F(A.Path), link=F("外章/有链接.md"), stale=F("讲义/冲突.md"), confidential=F(".obsidian/private.md"), doc=F("讲义/附件.pdf"), big=F("讲义/大.md",600000);
 Object.assign(root,{parent:{children:[root,stale,confidential,doc,big]}});
 const original=["---","未发送字段: 私有元数据","---","","# 条件","","任取一致门槛。","","~~~js","伪代码内容","~~~","","在每个点分别选择。"].join("\n");
 const files=[link,root,stale,confidential,doc,big]; let reads=0;
 const app:any={vault:{getFileByPath:(p:string)=>files.find(f=>f.path===p),cachedRead:async()=>{reads++;throw Error("unexpected read");}},metadataCache:{getFileCache:(f:any)=>f===root?{links:[{link:"外章/有链接.md"}]}:{},getFirstLinkpathDest:()=>link},workspace:{getLeavesOfType:()=>[[link,original],[stale,"旧"],[stale,"新"]].map(([file,text])=>({view:{file,getViewData:()=>text}}))}};
 const Items=await reading_candidates(app,excerpt(A),"比较门槛"); assert.equal(reads,0); assert.equal(Items.length,2);
 for(const E of Items) { assert.equal(E.Path,link.path); assert.equal(original.slice(E.From,E.To),E.Text); assert.doesNotMatch(E.Text,/元数据|伪代码/); }
 const round=make_pair(A,"agent",Items);Items[0].Text="修改"; assert.doesNotMatch(build_prompt("比较",round,null),/修改"|元数据|伪代码/);
});
test("explicit condition followup distinguishes proof failure from counterexample",()=>{
 assert.ok(condition_selection("设空间完备"));assert.ok(!condition_selection("把两式相加"));
 assert.match(explanation_question("condition"),/其余假设/); assert.match(explanation_question("condition"),/整合后的完整说明/);
});

test("unlinked unrelated passages are not prepared for send; direct links survive vocabulary changes",async()=>{
 const f=(path:string,body:string)=>({path,body,basename:path.split("/").pop(),extension:"md",stat:{size:100}});
 const r=f(A.Path,""), b=f("讲义/目录.md","矩阵对角元求和。"), c=f("讲义/收据.md","苹果和香蕉。"), d=f("讲义/行程.md","前往火车站。");
 Object.assign(r,{parent:{children:[r,b,c,d]}}); let linked=false;
 const app:any={vault:{getFileByPath:()=>r,cachedRead:async(f:any)=>f.body},metadataCache:{getFileCache:(file:any)=>file===r&&linked?{links:[{link:b.path}]}:{},getFirstLinkpathDest:()=>b},workspace:{getLeavesOfType:()=>[]}};
 assert.deepEqual(await reading_candidates(app,excerpt(A),"比较门槛"),[]);
 linked=true;c.body+="\n\n门槛随位置变化。";
 const items=await reading_candidates(app,excerpt(A),"比较门槛");
 assert.deepEqual(items.map(i=>i.Text).sort(),[b.body,"门槛随位置变化。"].sort());
 const original=make_pair(A,"agent",items), draft=without_candidate_file(original,b.path);
 const replay=structuredClone(draft); assert.doesNotMatch(build_prompt("比较",replay,null),/对角元|苹果|火车站/);
 assert.equal(validate_pair(draft).Items[0].Path,c.path);assert.equal(original.Pair!.Items.length,2);
 assert.throws(()=>without_candidate_file(draft,b.path)); assert.throws(()=>build_prompt("比较",without_candidate_file(draft,c.path),null));
});
