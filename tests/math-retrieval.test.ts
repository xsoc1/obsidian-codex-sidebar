import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import {expression} from "../src/math/expression";
import {BookStore} from "../src/pdf/book-store";
import {find_concepts,ConceptIndex} from "../src/pdf/concepts";
import {concept_vector,query_vector,restore_vectors,save_vectors,similarity} from "../src/pdf/embeddings";
import {type Location} from "../src/pdf/textbook";

test("roles follow the summation and optimization binders, not the literal letters",()=>{
	const S=expression(String.raw`\arg\min_{b\in\mathbb{R}}\sum_{j=1}^m w_j\left(z_j-b u_j\right)^2`);
	assert.deepEqual([S.Variables,S.Indices,S.Weights,S.Domain,S.Loss],[["b"],["j"],["w_j"],["b∈ℝ"],"二次误差最小化"]);
	const T=expression("min_t max_i |r_i(t)|");
	assert.deepEqual([T.Variables,T.Indices,T.Loss],[["t"],["i"],"最大误差最小化"]);
	assert.equal(expression("argmin_a ∑ᵢ |rᵢ|").Loss,"绝对偏差最小化");
	assert.equal(expression("min_t ∥u-tv∥").Loss,undefined);
	assert.equal(expression("∥x+y∥²+∥x-y∥²").Penalty,undefined);
	assert.equal(expression("limsup |a_n|^(1/n)").Loss,undefined);
	assert.equal(expression("∑ |a_i| < ∞").Loss,undefined);
	assert.equal(expression("min_b Σ r_i²+λ∥b∥₁").Penalty,"一范数惩罚");
	assert.deepEqual(expression("0≤q<1").Domain,["0≤q<1"]);
	assert.equal(expression("∀ε>0 ∃N ∀s ∀n≥N: P").Scope,"一致收敛");
	assert.equal(expression("∀s ∀ε>0 ∃N ∀n≥N: P").Scope,"逐点收敛");
});

const entry=(Name:string,Page:number):Location=>({Label:"命题 3."+Page,Page,Via:"user",Concept:{aliases:[Name]}});
test("BGE projections provide a dense bilingual lookup even without common characters",()=>{
	const A=entry("奇异值分解",1),B=entry("面积公式",2),C=entry("酉矩阵",3);
	const V=query_vector("singular value decomposition")!;
	assert.equal(V.length,96);
	assert.ok(similarity(V,concept_vector(A)!)>.65);
	const Index=new ConceptIndex<Location>();
	for(const E of [A,B,C]) { Index.add(E); }
	const Query="singular value decomposition";
	assert.deepEqual(Index.search(Query),find_concepts([A,B,C],Query));
	assert.equal(Index.search(Query)[0]?.Item,A);
	assert.deepEqual(Index.search("命题 99.1 "+Query),[]);
});

test("derived row cache is order independent, ignores stale keys and only changes corrected entries",()=>{
	const A=entry("极值定理",1),B=entry("正交投影",2);
	const X=save_vectors([A,B]);
	const [C,D]=structuredClone([B,A]);
	assert.ok(restore_vectors([C,D],X));
	assert.deepEqual(concept_vector(C),concept_vector(B));
	assert.equal(concept_vector(C)?.buffer,X.Bytes.buffer);
	D.Concept!.aliases=["单调收敛定理"];
	const Y=save_vectors([D,C]);
	assert.notDeepEqual(X.Bytes.slice(0,96),Y.Bytes.slice(0,96));
	assert.deepEqual(X.Bytes.slice(96),Y.Bytes.slice(96));
	assert.equal(restore_vectors([D,C],X),false);
	assert.equal(restore_vectors([D,C],{...Y,Revision:"not-current"}),false);
	assert.equal(restore_vectors([D,C],{...Y,Bytes:new Int8Array(1)}),false);
});

test("version one books survive upgrade, rollback writes, device isolation, pause and clear",async()=>{
	const DB=new IDBFactory();
	const Key={Scope:"test",Path:"教程.pdf",Pages:3,Version:"e".repeat(64),Stamp:"4:5"};
	const Read=new BookStore(DB);
	await Read.merge(await Read.read(Key),{Locations:[entry("立体几何",1),entry("奇异值分解",2)]});
	const raw=async(Erase=false)=>{
		const D=await new Promise<IDBDatabase>((resolve,reject)=>{
			const R=DB.open("codex-sidebar-textbooks-v1",1);R.onerror=()=>reject(R.error);R.onsuccess=()=>resolve(R.result);
		});
		return new Promise<unknown>((resolve,reject)=>{
			const TX=D.transaction("books","readwrite"),Store=TX.objectStore("books");
			const K=[JSON.stringify([Key.Scope,Key.Path]),Key.Version];
			const R=Store.get(K);
			R.onsuccess=()=>{ if(Erase) { const {Vectors,...Old}=R.result;Store.put(Old,K); } };
			TX.oncomplete=()=>{ D.close();resolve(R.result?.Vectors); };
			TX.onabort=()=>reject(TX.error);
		});
	};
	const Cached=await raw(true);
	assert.ok(Cached);
	assert.equal(await raw(),undefined);
	Read.close();
	const Second=new BookStore(DB);
	const Old=await Second.read(Key);
	assert.equal(Old.Data.Locations.length,2);
	assert.equal((await Second.read({...Key,Scope:"other"})).Data.Locations.length,0);
	assert.equal(await raw(),undefined);
	await Second.visit(Key);
	assert.deepEqual(await raw(),Cached);
	const Lease=await Second.control(Old,"pause");
	await assert.rejects(Second.merge(Lease,{Locations:[]}),/暂停/);
	await Second.control(Lease,"clear");
	assert.equal(await raw(),undefined);Second.close();
});
