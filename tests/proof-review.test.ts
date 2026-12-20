import {readFileSync} from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import {verify_proof as check} from "../src/math/proof/review";
import {proof_input,proof_block} from "../src/math/proof/markdown";
import {selected_proof} from "../src/interactive/proof-source";
import {text_identity} from "../src/markdown-blocks";
import type {ChatMessage} from "../src/history";

const proof=(A:string,G:string,...Steps:string[])=>[A?"已知："+A:"","目标："+G,...Steps].filter(Boolean).join("\n");
test("stop at the first broken step even if the target is true; do not import a later or sibling fact",()=>{
	const R=check(proof("x>0","x²≥0","1. x≥0","2. x≥1","3. x²≥0"));
	assert.equal(R.State,"conflict");assert.equal(R.Issue?.Number,2);
	assert.equal(R.Witness,"x=1/2");assert.equal(R.Rows.at(-1),R.Issue);
	assert.equal(check(proof("x>0","x≥1","x>0")).Issue?.Stage,"target");
	assert.equal(check(proof("","x=x","由 1 得 x=x")).State,"gap");
	assert.equal(check(proof("","x=x","情形 x>0","x=x","情形 x≤0","由 1：x=x")).State,"gap");
	assert.equal(check(proof("0<x<2","x<5","1. x<3","2. 由 1 得 x<5")).State,"verified");
});

test("coverage includes boundary cases and interval endpoints; impossible inputs cannot approve a derivation",()=>{
	const missing=check(proof("","x²≥0","情形 x<0","x²≥0","情形 x>0","x²≥0"));
	assert.equal(missing.State,"gap");assert.equal(missing.Issue?.Stage,"coverage");
	assert.equal(missing.Witness,"x=0");
	assert.equal(check(proof("x<1;x≥1","1=0","1=0")).Issue?.Stage,"premises");
	assert.equal(check(proof("x=x","x=x","情形 x=x","x=x","情形 x>0","x=x")).State,"verified");
	assert.equal(check(proof("x≥0","x=x","情形 x≥0","x=x","情形 x<0","x=x")).Issue?.Stage,"case");
});

test("polynomial, denominator and differentiation steps keep the correct algebraic domain",()=>{
	for(const [A,G] of [
		["x>2","(x-1)/(x-2)>1"],["0<x<1","x(1-x)>0"],["x<0","1/x<0"],
		["x≠-1","D_x(x/(x+1))=1/(x+1)^2"],["","(x-y)²+2xy=x²+y²"],
		["","2x²+2xy+3y²≥0"],["","2xy≤x²+y²"],["","|x-y|≤|x|+|y|"],
		["0<t<1","0<t(1-t)≤1/4"],["","\\sqrt{x^2}=|x|"],["x≤y;z≤w","x+z≤y+w"]
	]){
		const V=check(proof(A,G,G));
		assert.equal(V.State,"verified",G+" "+V.Reason);
	}
	for(const [A,G] of [
		["x²≥0","x≥0"],["x≠0","1/x>0"],["x≥0","1/x≥0"],["x≤0","0/x=0"],
		["","D_x(|x|)=1"],["","(x/y)y=x"],["a≥0;b≤0","ab>0"],["x>0","x²≥x"],
		["","xy>0"],["","x²+y²+1<0"],["","x²-y²≥0"],["","\\sqrt{x^2}=x"],
		["x>0","x²<0"],["","1/(x-y)^2≥0"],["","D_t(1/t)=-1/t²"]
	]) { assert.notEqual(check(proof(A,G,G)).State,"verified",G); }
});

test("monadic proofs distinguish varying witnesses from one common witness and separate branch scopes",()=>{
	const R=check(proof("∃x:P(x);∃x:Q(x)","∃x:P(x)∧Q(x)","∃x:P(x)∧Q(x)"));
	assert.equal(R.State,"conflict");assert.match(R.Witness!,/元素 1.+元素 2/);
	const All="∀x:Q(x)";
	assert.equal(check(proof("∀x:P(x);∀x:P(x)→Q(x)",All,All)).State,"verified");
	assert.equal(check(proof("∀x:P(x);∃x:¬P(x)",All,All)).Issue?.Stage,"premises");
	const X="P∨¬P";
	assert.equal(check(proof("",X,"情形 P",X,"情形 ¬P",X)).State,"verified");
	for(const G of ["∀x:Q(y)","P→Q↔R↔S","∀x∀y:P(x)→Q(y)","∀x:P(x)∧P(g(x))","∃x:R(x,x)"])
	{ assert.notEqual(check(proof("",G,G)).State,"verified",G); }
});

test("induction requires a real base and an independent polynomial identity for the successor",()=>{
	const run=(Base:string,Step:string,G:string,L:string)=>check("归纳："+Base+"；"+Step+"\n目标："+G+"\n"+L);
	assert.equal(run("S(0)=0","S(n+1)=S(n)+2n+1","S(n)=n²","S(n+1)=(n+1)²").State,"verified");
	assert.equal(run("S(0)=2","S(n+1)=S(n)+1","S(n)=n","S(n+1)=n+1").Issue?.Stage,"base");
	assert.equal(run("S(1)=1","S(n+1)=S(n)+1","S(n)=n²","S(n+1)=n²+1").Issue?.Stage,"target");
	assert.notEqual(run("S(0)=1","S(n+1)=S(n+1)","S(n)=1","S(n+1)=1").State,"verified");
});

test("a complete Markdown callout or selected equality chain keeps all intermediate steps",()=>{
	const A=String.raw`$$\begin{aligned}(x+y)^2&=x^2+2xy+y^2\\ &= (x+y)(x+y)\end{aligned}$$`;
	const Lines=proof_input(A);
	assert.equal(check(Lines).State,"verified");
	assert.equal(check(proof_input(A.replace("2xy","xy"))).State,"conflict");
	assert.equal(proof_input("x≤y≥z"),"x≤y≥z");
	assert.equal(proof_input("已知 x=0，未必有 x/x=1"),"已知 x=0，未必有 x/x=1");
	const M="> [!example]- 核验推导\n> 已知：$0<x<1$\n> 目标：$x²<x$\n> 1. $1-x>0$\n> 2. $x(1-x)>0$\n> 3. $x²<x$";
	assert.equal(check(proof_input(M)).State,"verified");
	assert.equal(proof_block(M+"\n\n"+M),undefined);
	assert.equal(proof_block("~~~\n"+M+"\n~~~"),undefined);
	const Msg:ChatMessage={Id:"a",Text:M,Role:"assistant"};
	const Q={SessionId:"s",MessageId:"a",SelectedText:"渲染后",SourceText:M,SelectedTruncated:false,SourceTruncated:false,SourceStatus:"completed" as const,
		SourceVersion:text_identity(M),Mapping:"source-blocks" as const,SourceBlocks:[{Id:"1",From:0,To:M.length,Text:M,Kind:"quote"}]};
	assert.equal(selected_proof(Q,"s",[Msg]).Text,M);
	assert.throws(()=>selected_proof(Q,"s",[{...Msg,Text:M+"变"}]),/变化/);
	assert.throws(()=>selected_proof({...Q,SelectedTruncated:true},"s",[Msg]),/不完整/);
});

test("short TeX fractions in actual-looking aligned steps keep both arguments and their signs",()=>{
	const Goal=String.raw` r\geq \frac{5}{2}`;
	const Conditions=String.raw`|1-b|\leq r；|4+b|\leq r`;
	const Steps=[String.raw`1-b\leq r`,String.raw`4+b\leq r`,String.raw`5\leq 2r`];
	for(const End of [String.raw`r\geq\frac52`,String.raw`r\ge\frac 5 2`,String.raw`r\ge\frac{5}2`,String.raw`r\ge\tfrac5{2}`])
	{ assert.equal(check(proof(Conditions,Goal,...Steps,End)).State,"verified"); }
	assert.equal(check(proof(Conditions,Goal,...Steps,String.raw`r\ge\frac72`)).State,"conflict");
	for(const Invalid of [String.raw`\frac123`,String.raw`\frac03.4`,String.raw`\fraction{1}{1}`,String.raw`\frac50`])
	{ assert.notEqual(check(proof("","0=0",Invalid+"=1","0=0")).State,"verified"); }
});

test("none of the locked refusal cases or oversize inputs can be approved",()=>{
	const Rows=readFileSync("tests/fixtures/proof-refusals-390.tsv","utf8").trimEnd().split(/\r?\n/).slice(1);
	for(const Line of Rows)
	{
		const [Name,Text]=Line.split("\t"),N=Text.indexOf("；目标：");
		const Body=N<0?Text.replaceAll("；","\n"):Text.slice(0,N)+Text.slice(N).replaceAll("；","\n");
		assert.notEqual(check(Body).State,"verified",Name);
	}
	for(const S of ["x=x\n".repeat(10000),"¬".repeat(300)+"P","1=1;alert(0)","(x+y+t+a+b+c+d)^16=1","x^9999=1"])
	{ assert.notEqual(check(proof("",S,S)).State,"verified"); }
});
