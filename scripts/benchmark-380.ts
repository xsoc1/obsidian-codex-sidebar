// Run from the source root with node --import tsx. An optional checkout
// argument loads the released scorer, never different questions or answers.
import {readFileSync} from "node:fs";
import {resolve} from "node:path";
import {createRequire} from "node:module";
import assert from "node:assert/strict";
import type {Location} from "../src/pdf/textbook";

const Root=resolve(process.argv[2]??".");
const source=createRequire(resolve(Root,"package.json"));
const {find_concepts,ConceptIndex}:typeof import("../src/pdf/concepts")=source("./src/pdf/concepts.ts");
const Cases=readFileSync("tests/fixtures/semantic-380.tsv","utf8").trimEnd().split(/\r?\n/).slice(1).map(Line=>{
	const Row=Line.split("\t");
	assert.ok(Row.length===4 && Row.every(Boolean));
	return Row;
});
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
const Summary={
	questions:Queries.length,top1:Queries.filter(Q=>Q.rank===1).length,top3:Queries.filter(Q=>Q.rank&&Q.rank<=3).length,
	top5:Queries.filter(Q=>Q.rank&&Q.rank<=5).length,aboveNeighbour:Queries.filter(Q=>Q.ahead).length
};
console.log(JSON.stringify({Summary,Queries},null,2));
