// Run from the source root with node --import tsx. An optional checkout
// argument loads the released scorer, never different questions or answers.
import {readFileSync,existsSync} from "node:fs";
import {resolve} from "node:path";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import type {Location} from "../src/pdf/textbook";

const Root=resolve(process.argv[2]??".");
const source=createRequire(resolve(Root,"package.json"));
const {find_concepts,ConceptIndex}:typeof import("../src/pdf/concepts")=source("./src/pdf/concepts.ts");
const {scalar_check}:typeof import("../src/interactive/assumptions")=source("./src/interactive/assumptions.ts");
const Verifier=existsSync(resolve(Root,"src/math/check.ts"))?source("./src/math/check.ts").check_step:undefined;
function data(Name:string,N:number)
{
	return readFileSync("tests/fixtures/"+Name+"-380.tsv","utf8").trimEnd().split(/\r?\n/).slice(1).map(Line=>{
		const Row=Line.split("\t");assert.ok(Row.length===N && Row.every(Boolean)||N===5 && Row.length===5 && Row[1] && Row[3] && Row[4]);
		return Row;
	});
}

const Cases=data("semantic",4);
const Entries:Location[]=Cases.map(([Title,Terms],I)=>({Page:I+1,Via:"answer",
	Label:"定理 "+(I+1)+".1",Concept:{aliases:[Title],terms:Terms.split(";")}}));
const Titles=Cases.map(L=>L[0]);
assert.equal(new Set(Titles).size,122);
assert.equal(new Set(Cases.map(L=>L[2])).size,122);
const Index=new ConceptIndex<Location>();
for(const E of Entries) { Index.add(E); }
const External:{concept:string;question:string;page:number;revision:number}[]|undefined=
	process.argv[3]?JSON.parse(readFileSync(process.argv[3],"utf8")):undefined;
const Questions=External?.map(R=>({...R,position:Titles.indexOf(R.concept)}))??
	Cases.map((L,position)=>({question:L[2],position}));
const Queries=Questions.map(({question:Q,position:I},J)=>{
	const [Name,,,Other]=Cases[I];
	assert.ok(Name!==Other && Titles.includes(Other));
	const Ref=find_concepts(Entries,Q);
	const Hits=Index.search(Q);
	assert.deepEqual(Hits.map(H=>[H.Item.Page,H.Score]),Ref.map(H=>[H.Item.Page,H.Score]),Q);
	const Score=(N:number)=>Hits.find(H=>H.Item.Page===N+1)?.Score??0;
	const Best=Score(I);
	// Worst rank among ties: changing chapter order cannot improve a score.
	return {name:Name,page:External?.[J].page,revision:External?.[J].revision,
		rank:Best?Hits.filter(H=>H.Score>=Best).length:null,ahead:Best>Score(Titles.indexOf(Other)),
		first:Hits.slice(0,3).map(H=>[Titles[H.Item.Page-1],H.Score]),reason:Hits[0]?.Related};
});
const Steps=data("inferences",5);
assert.equal(new Set(Steps.map(L=>L[1])).size,112);
const Judgments=Steps.map(([Type,Title,Premise,Bad,Control])=>{
	const application=Type==="条件"||Type==="缺口";
	const check=(Step:string)=>{
		const [Goal,Given]=application?[Premise,Step]:[Step,Premise];
		return Verifier?Verifier(Goal,Given).State:scalar_check(Goal,Given)??"unknown";
	};
	const wrong=check(Bad),right=check(Control);
	return {title:Title,type:Type,wrong,right,correct:wrong===(Type==="缺口"?"gap":"conflict"),accepted:right==="consistent"||right==="match"};
});
const Summary={
	questions:Queries.length,top1:Queries.filter(Q=>Q.rank===1).length,top3:Queries.filter(Q=>Q.rank&&Q.rank<=3).length,
	top5:Queries.filter(Q=>Q.rank&&Q.rank<=5).length,aboveNeighbour:Queries.filter(Q=>Q.ahead).length,
	steps:Judgments.length,identified:Judgments.filter(J=>J.correct).length,controls:Judgments.filter(J=>J.accepted).length,
	wronglyRejected:Judgments.filter(J=>["conflict","gap"].includes(J.right)).length,
	wronglyAccepted:Judgments.filter(J=>["consistent","match"].includes(J.wrong)).length
};
console.log(JSON.stringify({Summary,Queries,Judgments},null,2));
