// Use one immutable set of masked texts in both directions. Never ship
// queries or page contents. Export only revision IDs, ranks and counts.
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import type {Location} from "../src/pdf/textbook";

const [File,Checkout=".",Group="transfer"]=process.argv.slice(2);
assert.ok(Group==="transfer"||Group==="reserve");
const source=createRequire(resolve(Checkout,"package.json"));
const {find_concepts,ConceptIndex}:typeof import("../src/pdf/concepts")=source("./src/pdf/concepts.ts");
const Leads:{concept:string;question:string;page:number;revision:number}[]=JSON.parse(readFileSync(File,"utf-8"));
const Words=new Set(readFileSync("scripts/encoding/vocabulary.txt","utf-8").split(/\r?\n/).flatMap(S=>S.split(";")));
const Entries:Location[]=readFileSync("tests/fixtures/"+Group+"-390.tsv","utf-8").trimEnd().split(/\r?\n/).slice(1).map((Line,I)=>{
	const [,Name,Terms]=Line.split("\t");
	return {Page:I+1,Label:"命题 "+(I+1)+".1",Via:"answer",Concept:{aliases:[Name],terms:Terms.split(";")}};
});
assert.equal(Entries.length,Group==="reserve"?160:212);
assert.equal(new Set(Leads.map(L=>L.concept)).size,Leads.length);
assert.equal(new Set(Leads.map(L=>L.page)).size,Leads.length);
const Index=new ConceptIndex<Location>();
for(const E of Entries) { Index.add(E); }
const Cases=Leads.map(({concept,question,page,revision})=>{
	assert.ok(question && Number.isInteger(page) && Number.isInteger(revision));
	const Target=Entries.find(E=>E.Concept!.aliases![0]===concept);
	assert.ok(Target);
	const Hits=find_concepts(Entries,question);
	const Shelf=Index.search(question);
	const Scores=(A:typeof Hits)=>A.map(H=>[H.Item.Page,H.Score]);
	assert.deepEqual(Scores(Hits),Scores(Shelf),"Index and scan disagree for public page "+page);
	const Hit=Hits.find(H=>H.Item===Target);
	const Rank=Hit?Hits.filter(H=>H.Score>=Hit.Score).length:null;
	return {page,revision,concept,rank:Rank,unlisted:!Words.has(concept)};
});
function counts(S:typeof Cases)
{
	const ranks=S.map(R=>R.rank??Infinity);
	const at=(K:number)=>ranks.filter(R=>R<=K).length;
	return {n:S.length,top1:at(1),top3:at(3),top5:at(5),top12:at(12),
		mrr:Number((ranks.reduce((N,V)=>N+1/V,0)/S.length).toFixed(4))};
}
console.log(JSON.stringify({all:counts(Cases),unlisted:counts(Cases.filter(C=>C.unlisted)),cases:Cases},null,2));
