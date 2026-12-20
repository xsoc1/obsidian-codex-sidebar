import {test} from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import {BookStore} from "../src/pdf/book-store";
import {Bookshelf} from "../src/pdf/bookshelf";
import {book_hints, type BookIdentity, type Location} from "../src/pdf/textbook";
import {BookTurn} from "../src/pdf/book-turn";
import {PdfLookup} from "../src/pdf/lookup";

const A={Scope:"local",Path:"甲/逼近.pdf",Pages:40,Version:"a".repeat(64),Stamp:"1:121"};
const B={...A,Path:"乙/拟合.pdf",Pages:50,Version:"b".repeat(64),Stamp:"2:222"};
const C={...A,Path:"丙/拟合.pdf",Version:"c".repeat(64),Stamp:"3:333"};
const LocationA:Location={Label:"定理 3.1",Page:3,Via:"answer",Concept:{terms:["正交投影","最佳逼近"],symbols:[{symbol:"T(f)",meaning:"最佳逼近系数"}]}};
const LocationB:Location={Label:"命题 4.2",Page:8,Via:"answer",Concept:{terms:["最小二乘","残差平方和"],symbols:[{symbol:"a",meaning:"最优斜率"}]}};
const LocationC:Location={Label:"定理 3.1",Page:10,Via:"answer",Concept:{terms:["压缩映射"],symbols:[{symbol:"T(f)",meaning:"映射的值"}]}};
const known=(Path:string)=>[A,B,C].find(I=>I.Path===Path)?.Stamp;
const check=()=>{};
async function add(Store:BookStore,Id:BookIdentity,Item:Location)
{
	return Store.merge(await Store.read(Id),{Locations:[Item]});
}
async function fixture()
{
	const Factory=new IDBFactory(),S=new BookStore(Factory);
	const Active=await add(S,A,LocationA);
	await add(S,B,LocationB);await add(S,C,LocationC);
	await add(S,{...B,Scope:"other/backend"},LocationC);
	await add(S,{...A,Scope:"other/vault"},LocationB);
	const Shelf=new Bookshelf(S,known);
	await Shelf.load(Active,check);
	const [a,b,c]=[A,B,C].map(I=>Shelf.items(I.Path)[0]);
	return {Factory,S,Active,Shelf,a,b,c};
}
test("cross-book suggestions use meaning, not same symbols, same filenames or numbering; relations survive restart and can be undone",async()=>{
	const {Factory,S,Shelf,a,b,c}=await fixture();
	assert.equal(Shelf.total,3);assert.equal(Shelf.count,3);
	assert.deepEqual(Shelf.search(a,"").map(H=>H.Item.Volume.Path),[B.Path]);
	assert.equal(Shelf.search(a,"加权平方误差最小化")[0].Item.Label,"命题 4.2");
	assert.equal(Shelf.peers(a).length,0);
	const first=await S.relate(a,b,{Kind:"notation",LeftSymbol:"T(f)",RightSymbol:"a"},check);
	await assert.rejects(S.relate(b,a,{Kind:"equivalent"},check),/已有/);
	await S.relate(b,c,{Kind:"contrast"},check);
	S.close();
	const F=new BookStore(Factory),Index=new Bookshelf(F,known);
	await Index.load(await F.read(A),check);
	const left=Index.center(A.Path,3)!;
	const Peer=Index.peers(left)[0];
	assert.equal(Peer.Item.Volume.Path,B.Path);
	assert.equal(Peer.Other.Symbol,"a");
	assert.deepEqual(Index.peers(Peer.Item).map(N=>N.Item.Volume.Path),[A.Path,C.Path]);
	assert.equal(Index.peers(Peer.Item)[0].Other.Symbol,"T(f)");
	assert.equal(Index.peers(Index.peers(Peer.Item)[1].Item)[0].Forward,false);
	Index.Edges=await F.relate(Peer.Item,left,{Remove:first[0]},check);
	assert.equal(Index.peers(left).length,0);assert.equal(Index.peers(Peer.Item).length,1);
	await assert.rejects(F.relate(left,Peer.Item,{Remove:first[0]},check),/已变化/);
	assert.equal((await F.directory("other/backend")).Edges.length,0);
	F.close();
});

test("only same-scope unchanged endpoints can be linked; clear, pause and late events do not leak or recreate edges",async()=>{
	const {S,Active,Shelf,a,b,c}=await fixture();
	await assert.rejects(S.relate(a,{...b,Volume:{...b.Volume,Scope:"other/backend"}},{Kind:"basis"},check),/同一连接/);
	await assert.rejects(S.relate(a,b,{Kind:"notation",LeftSymbol:"U",RightSymbol:"a"},check),/记号/);
	let count=0;
	await assert.rejects(S.relate(a,b,{Kind:"equivalent"},()=>{if(++count>1)throw Error("版本已变化");}),/已变化/);
	assert.equal((await S.directory(A.Scope)).Edges.length,0);
	await S.relate(a,b,{Kind:"basis"},check);
	const Paused=await S.control(Active,"pause");
	assert.equal(Shelf.search(a,"最小二乘").length,0);
	const other=new Bookshelf(S,known);
	await other.load(await S.read(B),check);assert.equal(other.items(A.Path).length,0);assert.equal(other.peers(b).length,0);
	await assert.rejects(S.relate(a,c,{Kind:"concept"},check),/清除|暂停/);
	const Resume=await S.control(Paused,"enable");
	const again=new Bookshelf(S,known);
	await again.load(Resume,check);assert.equal(again.peers(again.center(A.Path,3)!).length,1);
	await S.control(Resume,"clear");
	assert.equal((await S.directory(A.Scope)).Edges.length,0);
	await assert.rejects(S.relate(a,b,{Kind:"concept"},check),/清除/);
	assert.equal((await S.read(B)).Data.Locations.length,1);
	await S.update(await S.read(C),D=>{D.Locations[0].Concept={aliases:["另一个映射"]};});
	await assert.rejects(S.relate(c,b,{Kind:"concept"},check),/条目/);
	assert.equal(Shelf.items(A.Path).length,1);
	S.close();
});

test("removing a symbol or a marked object removes only its own cross-book links",async()=>{
	const {S,Active,a,b,c}=await fixture();
	await S.relate(a,b,{Kind:"notation",LeftSymbol:"T(f)",RightSymbol:"a"},check);
	await S.relate(a,c,{Kind:"contrast"},check);
	const Next=await S.update(Active,D=>{D.Locations[0].Concept={terms:["选系数"]};});
	const Links=(await S.directory(A.Scope)).Edges;
	assert.deepEqual(Links.map(E=>E.Kind),["contrast"]);
	await S.update(Next,D=>{D.Locations=[];});
	assert.deepEqual((await S.directory(A.Scope)).Edges,[]);
	S.close();
});

test("notation recorded only on a formula is selectable at its statement without duplicating it or changing the source",async()=>{
	const S=new BookStore(new IDBFactory());
	const Original=await add(S,A,LocationA);
	const Claim={...LocationB,Concept:{terms:["加权最小二乘"]}};
	const Formula:Location={Page:8,Label:"式 4.3",Owner:"命题 4.2@8",Via:"answer",Concept:{symbols:[{symbol:"a₀",meaning:"最佳斜率"}]}};
	const Book=await S.merge(await S.read(B),{Locations:[Claim,Formula]});
	const Shelf=new Bookshelf(S,known);await Shelf.load(Original,check);
	const Left=Shelf.center(A.Path,3)!,Right=Shelf.center(B.Path,8)!;
	assert.equal(Right.Label,"命题 4.2");
	assert.deepEqual(Right.Notations,[{symbol:"a₀",meaning:"最佳斜率",from:"式 4.3"}]);
	assert.equal(Shelf.search(Left,"a_{0}")[0].Item.Label,"式 4.3");
	assert.equal(Shelf.search(Left,"a⁰").length,0);
	Shelf.Edges=await S.relate(Left,Right,{Kind:"notation",LeftSymbol:"T(f)",RightSymbol:"a₀"},check);
	assert.equal(Shelf.peers(Left)[0].Other.Symbol,"a₀");
	assert.equal((await S.read(B)).Data.Locations[0].Concept?.symbols,undefined);
	await S.update(Book,D=>{D.Locations=D.Locations.filter(I=>I.Label!==Formula.Label);});
	assert.equal((await S.directory(A.Scope)).Edges.length,0);S.close();
});

test("a changed, removed or old unverified book is not searched, and the API tool only sees the turn's own volume",async()=>{
	const {S,Active,a,b}=await fixture();
	await S.relate(a,b,{Kind:"equivalent"},check);
	const Shelf=new Bookshelf(S,path=>path===B.Path?"new":path===C.Path?undefined:A.Stamp);
	await Shelf.load(Active,check);
	assert.equal(Shelf.count,1);assert.equal(Shelf.peers(a).length,0);assert.deepEqual(Shelf.Unchecked,[B.Path]);
	const Legacy={...B,Path:"旧版.pdf",Stamp:undefined};
	await add(S,Legacy,LocationB);
	assert.deepEqual((await S.directory(A.Scope)).Legacy,[Legacy.Path]);
	await S.visit({...Legacy,Stamp:"6:770"});
	assert.deepEqual((await S.directory(A.Scope)).Legacy,[]);
	const hints=book_hints(Active.Data,3,"最小二乘");
	assert.deepEqual(hints.confirmed,[]);assert.equal(hints.entries[0].related_by,"二次误差最小化");
	const R=new PdfLookup({Path:A.Path,Page:3},async P=>{
		assert.equal(P,A.Path);
		return {...A,check,async text(){throw Error("no page requested");},async image(){throw Error("no image requested");}};
	},undefined,new BookTurn(S,A.Scope,A.Path,Reason=>assert.fail(Reason)));
	for(const action of ["index","locate"]){
		const Response=await R.run({action,query:"最小二乘"},true,()=>true);
		assert.deepEqual(Response.Refs,[]);
		assert.match(JSON.stringify(Response),/二次误差最小化/);
		assert.doesNotMatch(JSON.stringify(Response),/拟合\.pdf|命题 4\.2|最优斜率/);
	}
	await assert.rejects(R.run({action:"index",path:B.Path},true,()=>true),/不接受路径/);
	R.close();S.close();
});
