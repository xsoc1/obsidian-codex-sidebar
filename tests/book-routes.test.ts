import {test} from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import {BookStore} from "../src/pdf/book-store";
import {Bookshelf} from "../src/pdf/bookshelf";
import {endpoint, type ConnectionKind, type NamedItem} from "../src/pdf/book-network";
import {destination,notation_path,trails} from "../src/pdf/book-routes";
import {compare_conditions} from "../src/math/conditions";
import {criteria,differences} from "../src/math/comparison";
import {book_hints,location_id,type BookIdentity} from "../src/pdf/textbook";

const id=(I:number):BookIdentity=>({Path:"书"+I+".pdf",Scope:"test",Pages:2,Stamp:I+":7",Version:String(I).repeat(64)});
function sample(I:number):NamedItem
{
	return {Label:"定理 1.2",Page:1,Via:"user",Volume:{...id(I),Generation:0}};
}
const [A,B,C,D]=[1,2,3,4].map(sample);
function bridge(From:NamedItem,To:NamedItem,Kind:ConnectionKind,X?:string,Y?:string)
{
	return {From,To,Edge:{Left:endpoint(From,X),Right:endpoint(To,Y),Kind}};
}
test("direction and relation composition distinguish applications, reverse evidence, equivalence and comparisons",()=>{
	const From=bridge(A,B,"basis"),To=bridge(B,C,"basis"),Alt=bridge(B,C,"equivalent");
	assert.equal(trails(A,[From,To]).Results[0].Kind,"uses");
	assert.equal(trails(C,[From,To]).Results[0].Kind,"basis");
	assert.equal(trails(B,[From,To]).Results.length,0);
	assert.equal(trails(A,[From,bridge(C,B,"basis")]).Results.length,0);
	assert.equal(trails(A,[From,Alt]).Results[0].Kind,"uses");
	assert.equal(trails(A,[bridge(A,B,"equivalent"),Alt]).Results[0].Kind,"equivalent");
	assert.equal(trails(A,[From,bridge(B,C,"contrast")]).Results[0].Kind,"comparison");
	const Loop=trails(A,[From,To,bridge(C,A,"basis")]);
	assert.ok(Loop.Results.every(T=>destination(T)!==A&&T.Steps.length===2));
	assert.equal(trails(A,[From,bridge(B,{...C,Volume:{...C.Volume,Scope:"different"}},"basis")]).Results.length,0);
});
test("notation needs continuity through all legs; competing translations are visible but never picked silently",()=>{
	const AB=bridge(A,B,"notation","s","t"),BC=bridge(B,C,"notation","t","r");
	assert.equal(trails(A,[AB,bridge(B,C,"notation","T","r")]).Results.length,0);
	assert.deepEqual(notation_path(trails(C,[AB,BC]).Results[0]),["r","t","s"]);
	const Paths=trails(A,[AB,BC,bridge(A,D,"notation","s","u"),bridge(D,C,"notation","u","v")]);
	const Options=Paths.Results.filter(T=>destination(T)===C);
	assert.equal(Options.length,2);assert.ok(Options.every(T=>T.Ambiguous));
});
test("aligned ranges are conditional on the same goal and directed notation; omitted hypotheses are not inferred",()=>{
	const A=criteria("0≤k<1；空间完备","有唯一不动点")!,B=criteria("空间完备\n0≤p≤1","有唯一不动点")!;
	const Pair={Left:"k",Right:"p"};
	assert.equal(differences(A,B).Summary,"有条件尚未对应");
	const X=differences(A,B,Pair);
	assert.equal(X.Summary,"左侧条件更严");
	assert.match(X.Consequence!,/右侧版本/);
	assert.equal(X.Rows[0].Left,"0≤k<1");assert.equal(X.Rows[0].Right,"0≤p≤1");
	assert.match(differences(A,{...B,Conclusion:"迭代收敛"},Pair).Consequence!,/结论未对齐/);
	assert.equal(differences(A,criteria("空间不完备","")!,Pair).Summary,"有条件互斥");
	assert.equal(differences(A,criteria("0≤p_1<1","")!,Pair).Summary,"有条件尚未对应");
	assert.throws(()=>criteria("x<0;x≥0",""),/冲突/);
	assert.throws(()=>criteria("x>0; x > 0",""),/重复/);
	assert.throws(()=>criteria("x>0","[[笔记]]"));
	assert.equal(criteria("",""),undefined);
});

test("a confirmed same-book proof can continue into another book, until a concurrent condition change or removed bridge",async()=>{
	const Factory=new IDBFactory(),Store=new BookStore(Factory),Other=new BookStore(Factory);
	for(const I of [1,2,3]){
		const Seed=await Store.merge(await Store.read(id(I)),{Locations:[{Label:"定理 1.2",Page:1,Via:"user",Criteria:criteria("不应自动采用","")}]});
		assert.equal(Seed.Data.Locations[0].Criteria,undefined);
	}
	const Base=await Store.merge(await Store.read(id(1)),{Locations:[{Label:"例 1.4",Page:2,Via:"user"}],
		Links:[{From:location_id(A),To:"例 1.4@2",Kind:"application"}]});
	const check=()=>{},load=async()=>{
		const S=new Bookshelf(Store,P=>P[1]+":7");await S.load(await Store.read(id(1)),check);return S;
	};
	const S=await load();
	const [a,x]=S.items(A.Volume.Path),[b]=S.items(B.Volume.Path),[c]=S.items(C.Volume.Path);
	S.Edges=await Store.relate(b,a,{Kind:"basis"},check);
	S.Edges=await Store.relate(c,b,{Kind:"basis"},check);
	assert.equal(S.routes(x).Results.length,0);
	const Saved=await Store.update(Base,Data=>{
		Data.Links[0].Confirmed=true;
		Data.Locations[1].Criteria=criteria("p>0","私有对照结论");
	});
	assert.doesNotMatch(JSON.stringify(book_hints(Saved.Data,2)),/私有对照结论|p>0/);
	const Again=await load();
	const Route=Again.routes(Again.items(A.Volume.Path)[1]).Results.find(T=>destination(T).Volume.Path===C.Volume.Path)!;
	assert.equal(Route.Kind,"basis");assert.equal(Route.Steps.length,3);
	await Again.inspect(Route,check);
	const Old=await Other.read(id(2));
	await Other.update(Old,Data=>{Data.Locations[0].Criteria=criteria("p<1","");});
	await assert.rejects(Again.inspect(Route,check),/变化/);
	const Latest=await load(),First=Latest.items(A.Volume.Path)[0];
	const T=Latest.routes(First).Results[0];
	await Latest.inspect(T,check);
	const Edge=Latest.Edges[0];
	await Other.relate(Latest.items(Edge.Left.Path)[0],Latest.items(Edge.Right.Path)[0],{Remove:Edge},check);
	await assert.rejects(Latest.inspect(T,check),/关联已变化/);
	Other.close();Store.close();
});

test("strict bounds distinguish strength, overlap and inconsistent domains without changing the subject",()=>{
	for(const [A,B,R] of [
		["0<x≤1","0≤x≤1","stronger"],["0<t<1","t∈(0,1)","same"],["s≥1","s<1","disjoint"],
		["0≤x≤1","1≤x≤2","overlap"],["x>0","X>0","unknown"],["a₁>2","a₁>0","stronger"],
		["s≥0","s>0","weaker"],["x≤1","x<1","weaker"],["x>1/3","x≥0.333333333333","stronger"],
		["t>−0.50","t>-1/2","same"],["t>1/0","t>0","unknown"],["x<+0.5","x<1/2","same"],
		["空间完备","空间不完备","opposite"],["A 紧","B 非紧","unknown"],["∀u∃v:P","∃v∀u:P","scope"]
	]) { assert.equal(compare_conditions(A,B),R,A+" vs "+B); }
});
