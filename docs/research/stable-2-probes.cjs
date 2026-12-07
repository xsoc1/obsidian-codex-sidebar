// Read-only beta.31 probes. From the plugin root: node --import tsx docs/research/stable-2-probes.cjs
const assert = require("node:assert/strict");
const {buildSync} = require("esbuild"), {runInNewContext} = require("node:vm");
const {reading_candidates} = require("../../src/paired-candidates.ts");
const {make_pair, excerpt} = require("../../src/paired-reading.ts");
const {build_prompt} = require("../../src/prompt.ts");
const {load_state_file} = require("../../src/runtime/state-store.ts");
const {math_writing_skill} = require("../../src/skills.ts");

async function main() {
 const text="逐点收敛的指标依赖于点。", path="示例/量词.md", question="比较逐点收敛的定义";
 const A={Kind:"选区",Mode:"编辑",Mapping:"源文本",Path:path,SelectedText:text,Text:text,LineStart:0,LineEnd:0,Version:"fixture-v1",Heading:"",CapturedAt:"fixture",Truncated:false};
 const file=(name,body)=>({basename:name,path:"示例/"+name+".md",extension:"md",stat:{size:body.length},body});
 const root=file("量词",text), siblings=[file("收据","采购收据需要归档。"),file("食谱","烤箱预热后再放入面包。"),file("行程","周末参观博物馆。")];
 root.parent={children:[root,...siblings]};let reads=[];
 const app={vault:{getFileByPath:p=>p===path?root:null,cachedRead:async f=>{reads.push(f.basename);return f.body;}},metadataCache:{getFileCache:()=>({}),getFirstLinkpathDest:()=>null},workspace:{getLeavesOfType:()=>[]}};
 const candidates=await reading_candidates(app,excerpt(A),question);
 const wire=candidates.length?build_prompt(question,make_pair(A,"agent",candidates),null):"";
 console.log("Unlinked unrelated siblings: files read =",reads.length,"; full sibling sentences in prepared prompt =",siblings.filter(f=>wire.includes(f.body)).length,"; ordinary single-selection prompt =",siblings.filter(f=>build_prompt(question,A,null).includes(f.body)).length);

 const source=buildSync({entryPoints:["src/view.ts"],platform:"browser",format:"cjs",bundle:true,write:false,external:["obsidian"]}).outputFiles[0].text;
 const result={exports:{}};class Base {open(){}}
 runInNewContext(source,{module:result,exports:result.exports,structuredClone,require:()=>({ItemView:Base,Component:Base,Modal:Base})});
 const v=Object.create(result.exports.CodexView.prototype),actions=new Map(),pin=make_pair(A,"pin"),B={...A,Text:"已撤销选中的另一段。",SelectedText:"已撤销选中的另一段。",LineStart:5,LineEnd:5};
 let attached;v.Owner={State:{Settings:{AttachContext:true}},Session:{Id:"fixture"},Capture:{Snapshot:B,capture:async()=>null}};
 v.draft_scope=()=>"fixture";v.material_snapshot=()=>pin;v.input_blocked=()=>false;v.pair_action_button=(_,name,action)=>actions.set(name,action);v.accept_attachment=s=>(attached=s,true);
 v.pair_controls({createDiv:()=>({createSpan(){}})},pin);await actions.get("用当前选区作乙段")();
 console.log("Live capture null; cached B attached =",attached?.Pair?.Items[0]?.Text===B.Text);

 const old={ActiveId:"s",Settings:{Model:"fixture-model",Effort:"high",Fast:true,Completion:false},Sessions:[{Id:"s",Messages:[{Id:"q",Role:"user",Text:question,Prompt:"saved prompt",Context:A}]},{Id:"s2",ParentId:"s",Messages:[]}]};
 for(const [legacy,canonical] of [["data.json","desktop-state-v2.json"],["remote-r-state.json","remote-r-state-v2.json"]]){
  const bytes=JSON.stringify(old,null,2), files=new Map([[legacy,bytes]]);
  const adapter={exists:async p=>files.has(p),read:async p=>files.get(p),write:async(p,s)=>files.set(p,s)};
  await load_state_file(adapter,canonical,legacy);const restored=await load_state_file(adapter,canonical,legacy);
  assert.deepEqual(restored,{...old,SchemaVersion:2});assert.equal(files.get(legacy),bytes);
  console.log(legacy,"->",canonical,": IDs, branch, options, prompt, snapshot, legacy bytes preserved on reopen");
 }
 assert.throws(()=>math_writing_skill({data:[{cwd:"fixture",skills:[]}]},"fixture"),/math-writing/);
}
main().catch(e=>{console.error(e);process.exitCode=1;});
