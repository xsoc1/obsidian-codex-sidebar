import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {verify_proof} from "../src/math/proof/review";

const read=(File:string)=>readFileSync("tests/fixtures/"+File+"-390.tsv","utf8").trimEnd()
	.split(/\r?\n/).slice(1).map(L=>L.split("\t"));
const Durations:number[]=[];
function review(Body:string)
{
	const Start=performance.now();
	const R=verify_proof(Body);
	Durations.push(performance.now()-Start);
	return R;
}
const Pairs=read("proofs").map(([Family,Title,Givens,Target,Lines,At,Fault,Failure])=>{
	const Header=Givens==="—"?"":(Family==="归纳"?"归纳":"已知")+"："+Givens+"\n";
	const Steps=Lines.split(";");
	const Body=()=>Header+"目标："+Target+"\n"+Steps.join("\n");
	const A=review(Body());
	assert.ok(Steps.length>1 && Steps[Number(At)-1] && Steps[Number(At)-1]!==Fault);
	Steps[Number(At)-1]=Fault;
	const B=review(Body());
	const Correct=Failure==="coverage"?B.Issue?.Stage==="coverage" && B.State==="gap" && !!B.Witness:
		B.State==="conflict" && B.Issue?.Stage==="step" && B.Issue.At===Number(At);
	return {Family,Title,Pass:A.State==="verified",Correct,Witness:!!B.Witness,FalseApproval:B.State==="verified",
		Failure:Correct?undefined:{At:B.Issue?.At,Stage:B.Issue?.Stage,Reason:B.Reason,State:B.State},
		Control:A.Issue};
});
const Rejections=read("proof-refusals").map(([Title,Text])=>{
	// In the first header a semicolon separates premises. In the body it
	// encodes a newline. Keep the multiple and inconsistent givens intact.
	const Header=Text.indexOf("；目标：");
	const Body=Header<0?Text.replaceAll("；","\n"):Text.slice(0,Header)+Text.slice(Header).replaceAll("；","\n");
	const R=review(Body);
	return {Title,State:R.State,Stage:R.Issue?.Stage,Reason:R.Reason};
});
assert.equal(new Set(Pairs.map(P=>P.Title)).size,120);
assert.equal(Rejections.length,24);
Durations.sort((A,B)=>A-B);
const Stats={
	pairs:Pairs.length,localized:Pairs.filter(P=>P.Correct).length,controls:Pairs.filter(P=>P.Pass).length,
	counterexamples:Pairs.filter(P=>P.Witness).length,falseApprovals:Pairs.filter(P=>P.FalseApproval).length,
	unsupported:Rejections.length,unsupportedPassed:Rejections.filter(R=>R.State==="verified").length,
	p95ms:Number(Durations[Math.ceil(.95*Durations.length)-1].toFixed(2)),maxMs:Number(Durations.at(-1)!.toFixed(2))
};
console.log(JSON.stringify({Stats,Pairs,Rejections},null,2));
