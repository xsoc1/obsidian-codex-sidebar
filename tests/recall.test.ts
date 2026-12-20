import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import {find_concepts,ConceptIndex} from "../src/pdf/concepts";
import {BookStore} from "../src/pdf/book-store";
import {Bookshelf} from "../src/pdf/bookshelf";
import {reader_phrases} from "../src/pdf/recall";
import {topic_anchor} from "../src/math/topics";
import {book_hints, type Location} from "../src/pdf/textbook";
import {locate_math} from "../src/pdf/math-lookup";

const entries:Location[]=[
	["栅格边缘恢复","单侧跳跃量","邻域拟合","分段常数"],
	["栅格正交变换","采样率","能量损失"],
	["紧算子的有限秩逼近","正交投影","像集","算子范数"],
	["闭图像定理","线性映射","有界性"],
	["有界逆定理","完备","线性双射"]
].map(([Name,...terms],I)=>({Page:I+1,Via:"answer",Label:"命题 1."+(I+1),Concept:{aliases:[Name],terms}}));
test("neighbouring concepts cannot inherit an ungrounded definition merely by sharing a generic phrase",()=>{
	assert.equal(topic_anchor("康托定理",["概率的连续性"],["事件列","可列可加"]),"none");
	assert.equal(topic_anchor("弱导数",["区间上的弱导数"],[]),"clue");
	assert.equal(topic_anchor("最小二乘法",["线性标定"],["均方误差"]),"clue");
});
test("a large live search can stop between batches without affecting subsequent queries",async()=>{
	const X=new ConceptIndex<Location>();
	for(let I=0;I<1200;I++) { X.add({...entries[I%entries.length],Page:I+1}); }
	let Checks=0;
	assert.equal(await X.search_reader("格",()=>++Checks<3),undefined);
	for(const Q of ["格","紧算子的有限秩逼近","用算子的像集和正交投影能否推出范数逼近？"])
	{ assert.deepEqual(await X.search_reader(Q,()=>true),X.search(Q,true),Q); }
});
test("unfamiliar wording can combine heading, keywords and variant spellings without weakening an exact identifier",()=>{
	const Index=new ConceptIndex<Location>();
	for(const E of entries) { Index.add(E); }
	for(const [Q,Page] of [
		["读数在不连续点附近只有单侧跳跃量的信息，怎样用邻域内的观测去拟合分段常数的轮廓并恢复边缘？",1],
		["如何把緊算子的像集先投影到有限維空間，能否得到算子範數上的逼近？",3],
		["某个完备空间到另一个完备空间之间的有界线性双射的逆为什么有界",5],
		["命题 1.2 里提到的分段常数与单侧跳跃量在哪里？",2],
		["命题 1.7 里提到的分段常数与单侧跳跃量在哪里？",undefined]
	] as const)
	{
		const Rows=find_concepts(entries,Q);
		assert.equal(Rows[0]?.Item.Page,Page,Q);
		assert.deepEqual(Index.search(Q),Rows);
	}
});

test("the operation a reader describes can point to a bare theorem name without invented book content",()=>{
	const L:Location[]=["介值定理","罗尔定理","开映射定理","闭图像定理","一致有界原理","法图引理","泰勒公式","单调收敛定理"]
		.map((Label,I)=>({Label,Page:I+1,Via:"text"}));
	const Shelf=new ConceptIndex<Location>();
	for(const E of L) { Shelf.add(E); }
	for(const [Q,Name] of [
		["每个向量固定后，所有线性算子作用在它上面的长度都有限制，整个算子族能否有一个共同的范数界？","一致有界原理"],
		["在端点处有相同函数值，在两端之间光滑，能不能保证某个内部点处导数是零？","罗尔定理"],
		["实连续函数在区间上能够达到端点函数值中间的每个值","介值定理"]
	]){
		const A=find_concepts(L,Q);
		assert.equal(A[0]?.Item.Label,Name);
		assert.deepEqual(Shelf.search(Q),A);
		assert.equal(A[0].Item.Concept,undefined);
	}
});

test("a saved private phrase is a reader hint, never a tool search field or a model-written edit",async()=>{
	const DB=new IDBFactory(),Store=new BookStore(DB);
	const A={Path:"one.pdf",Scope:"user",Stamp:"1:5",Version:"a".repeat(64),Pages:5};
	const B={...A,Path:"two.pdf",Stamp:"2:6",Version:"b".repeat(64)};
	const Phrase="那本橘色封皮第三行的办法";
	const Seed=await Store.merge(await Store.read(A),{Locations:[{...entries[0],Phrases:[Phrase]}]});
	assert.equal(Seed.Data.Locations[0].Phrases,undefined);
	const P=await Store.update(Seed,D=>D.Locations[0].Phrases=reader_phrases(Phrase));
	assert.equal(P.Data.Locations[0].Curated,undefined);
	await Store.merge(P,{Locations:[{...entries[0],Phrases:["迟到的回答"]}]});
	const Origin=await Store.merge(await Store.read(B),{Locations:[entries[1]]});
	Store.close();
	const Next=new BookStore(DB),Data=(await Next.visit(A)).Data;
	assert.deepEqual(Data.Locations[0].Phrases,[Phrase]);
	const Hits=find_concepts(Data.Locations,Phrase+"？",true);
	assert.equal(Hits[0].Related,"已记住的问法");
	const Shelf=new Bookshelf(Next,Path=>Path===A.Path?A.Stamp:B.Stamp);
	await Shelf.load(Origin,()=>{});
	assert.equal(Shelf.search(Shelf.items(B.Path)[0],Phrase)[0].Related,"已记住的问法");
	assert.doesNotMatch(JSON.stringify(book_hints(Data,1,Phrase)),/封皮|已记住/);
	const Locations=await locate_math(Phrase,{...A,check(){},async text(){throw Error();},async image(){throw Error();}},
		new Map(),new Map(),()=>{},Data.Locations);
	assert.doesNotMatch(JSON.stringify(Locations.concepts??[]),/封皮|已记住/);
	assert.equal((await Next.read({...A,Scope:"other"})).Data.Locations.length,0);
	assert.equal((await Next.read({...A,Version:"d".repeat(64)})).Data.Locations.length,0);
	assert.throws(()=>reader_phrases(Phrase+"\n"+Phrase+"？"));
	assert.throws(()=>reader_phrases("x".repeat(161)));
	await Next.control(P,"clear");assert.equal((await Next.read(A)).Data.Locations.length,0);Next.close();
});
