import {test} from "node:test";
import assert from "node:assert/strict";
import {find_concepts, ConceptIndex} from "../src/pdf/concepts";
import {book_hints, empty_book, type Location} from "../src/pdf/textbook";

const Book={Scope:"a",Path:"三次测量.pdf",Pages:75,Version:"a".repeat(64)};
const Entries:Location[]=[
	{Label:"定理 3.1",Page:3,Through:4,Via:"answer",Concept:{
		aliases:["最佳逼近系数"],terms:["正交投影","最佳逼近","存在唯一性"],
		symbols:[{symbol:"T(f)",meaning:"使误差最小的系数"},{symbol:"E(t)",meaning:"加权误差平方"}]}},
	{Label:"例 4.1",Page:5,Via:"answer",Concept:{terms:["最佳逼近系数","非负约束"]}},
	{Label:"引理 5.1",Page:7,Via:"answer",Concept:{aliases:["绝对误差最小化","中位数"]}},
	{Label:"定理 10.3",Page:25,Via:"text",Concept:{aliases:["一致有界原理"]}},
	{Label:"命题 10.1",Page:22,Via:"text",Concept:{aliases:["逐点收敛"]}},
	{Label:"命题 10.2",Page:23,Via:"text",Concept:{aliases:["一致收敛"]}},
	{Label:"定理 11.2",Page:51,Via:"bookmark",Concept:{aliases:["控制收敛定理"]}},
	{Label:"定理 11.3",Page:52,Via:"bookmark",Concept:{aliases:["单调收敛定理"]}},
	{Label:"定理 12.1",Page:56,Via:"user",Concept:{aliases:["压缩映射原理"]}},
];
test("locating a result by its objective works on the original 3.6 terms and explains the semantic match",()=>{
	const D={...empty_book(Book),Locations:Entries};
	for(const q of ["最小二乘","最小化加权平方误差","使偏差平方最小的参数","怎样选斜率才让残差的平方和最小","weighted least squares",
		"argmin_t ||f-tq||²",String.raw`\arg\min_t \lVert v-tu\rVert^2`]){
		const rows=find_concepts(Entries,q);
		assert.equal(rows[0]?.Item.Page,3,q);
		assert.ok(!rows.some(H=>H.Item.Page===7),q);
		const H=book_hints(D,5,q);
		assert.equal(H.entries[0]?.name,"定理 3.1");
		assert.equal(H.confirmed.length,0);
	}
});
test("postings preserve semantic ranking, do not conflate the quantifiers, and do not label general best approximation least squares",()=>{
	const idx=new ConceptIndex<Location>();
	const A=[...Entries,{Label:"最佳逼近定理",Page:71,Via:"answer" as const,Concept:{terms:["一般赋范空间"]}}];
	for(const L of A) { idx.add(L); }
	for(const q of ["最小二乘","T(f)","argmin ||v-tu||²","式 2.4","逐点","定理","共鸣定理","定理 3.1","误差最小","一致有界性","投影","3.1"]){
		assert.deepEqual(idx.search(q),find_concepts(A,q),q);
	}
	assert.deepEqual(idx.search("最小二乘").map(H=>H.Item.Page),[3]);
	assert.deepEqual(idx.search("∀x ∀ε>0 ∃N").map(H=>H.Item.Page),[22]);
	assert.deepEqual(idx.search("\\forall \\varepsilon>0\\ \\exists N\\ \\forall x").map(H=>H.Item.Page),[23]);
});
test("semantic retrieval distinguishes neighbouring hypotheses and preserves exact ID and symbol queries",()=>{
	for(const [Q,P] of [["共鸣定理",25],["Banach-Steinhaus",25],["可积函数控制下能否交换极限与积分",51],
		["每一点可以取不同的 N",22],["同一个 N 对所有点都有效",23],["Banach fixed point theorem",56],
		["绝对误差最小化",7],["T(f)",3],["定理 3.1",3]] as const)
	{ assert.equal(find_concepts(Entries,Q)[0]?.Item.Page,P,Q); }
	for(const Q of ["定理 3.10","t(f)","不存在的三角形","定理 8.2 的最小二乘"])
	{ assert.equal(find_concepts(Entries,Q).length,0,Q); }
});
