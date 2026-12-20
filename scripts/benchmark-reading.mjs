// Local developer check. Run from a trusted checkout. Only uses PDF.js
// from the running desktop host; it does not send a prompt or open a note.
import {build} from "esbuild";
import {spawnSync} from "node:child_process";
import {mkdtempSync,readFileSync,writeFileSync,statSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {cases} from "./fixtures/textbook-cases.mjs";

const [Books,Mode]=process.argv.slice(2);
if(Mode && Mode!=="--focus-only") { throw Error("Only --focus-only is supported for older readers"); }
const Cli=process.env.CODEX_READING_CLI,Vault=process.env.CODEX_READING_VAULT;
if(!Books || !Cli || !Vault) { throw Error("Set CODEX_READING_CLI and CODEX_READING_VAULT; pass the directory containing hardy.pdf and osgood.pdf"); }
const Base=resolve(Books), Repo=process.cwd();
const Version=JSON.parse(readFileSync(join(Repo,"manifest.json"),"utf8")).version;
const Fixture=fileURLToPath(new URL("./fixtures/textbook-run.mjs",import.meta.url));
const Files=["hardy","osgood"].map(Name=>{
	const Path=join(Base,Name+".pdf");
	if(statSync(Path).size>80*1024*1024) { throw Error("Unexpected textbook size"); }
	return {Name,Path};
});
const Result=await build({
	stdin:{contents:readFileSync(Fixture,"utf8"),resolveDir:Repo},
	bundle:true,format:"iife",globalName:"Probe",platform:"browser",write:false,
	plugins:[{name:"native-pdfjs",setup(B){
		B.onResolve({filter:/^obsidian$/},()=>({path:"pdfjs",namespace:"native"}));
		B.onLoad({filter:/.*/,namespace:"native"},()=>({contents:"export const loadPdfJs=()=>app.plugins.getPlugin('codex-sidebar').Capture.Pdf.Load();"}));
	}}]
});
const Root=mkdtempSync(join(tmpdir(),"codex-textbook-")),Target=join(Root,"run.cjs"),Report=join(Root,"report.json");
const Spec={files:Files,cases:Mode?cases.filter(C=>C.action==="focus"):cases};
const Body="(async()=>{\n"+Result.outputFiles[0].text+"\nconst fs=require('fs');"+
	"const result=await Probe.run("+JSON.stringify(Spec)+",fs);"+
	"fs.writeFileSync("+JSON.stringify(Report)+",JSON.stringify(result,null,2));return 'completed';})()";
writeFileSync(Target,Body,{flag:"wx"});
const Invoke="eval(require('fs').readFileSync("+JSON.stringify(Target.replaceAll("\\","/"))+",'utf8'))";
const Call=spawnSync(Cli,["vault="+Vault,"eval","code="+Invoke],{encoding:"utf8",timeout:90000,windowsHide:true});
if(Call.error || Call.status!==0 || !Call.stdout.includes("=> completed")) {
	throw Call.error??Error("Native probe did not complete: "+(Call.stdout||Call.stderr).slice(0,480));
}
const Rows=JSON.parse(readFileSync(Report,"utf8"));
console.table(Rows.map(({id,ok,ms,actualPage,position,receipt})=>({id,ok,ms,actualPage,position,receipt})));
for(const Action of ["focus","track"]){
	const Group=Rows.filter(R=>R.action===Action);
	if(Group.length) { console.log(Action,Group.filter(R=>R.ok).length+"/"+Group.length); }
}
console.log(Version,Report);
if(Rows.length!==Spec.cases.length || Rows.some(R=>!R.ok)) { process.exitCode=1; }
