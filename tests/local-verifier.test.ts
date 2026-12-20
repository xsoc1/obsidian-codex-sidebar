import assert from "node:assert/strict";
import {test} from "node:test";
import {check_step} from "../src/math/check";
import {compare_conditions} from "../src/math/conditions";

test("independent scalar kernel gives an exact reason or a true counterexample",()=>{
	const check=(Goal:string,Given="",State="consistent")=>{
		const V=check_step(Goal,Given);assert.equal(V.State,State,Goal+" : "+V.Reason);return V.Reason;
	};
	check(String.raw`$\frac{u^4-v^4}{u-v}=(u+v)(u^2+v^2)$`,"u≠v");
	check("x/x=1","","gap");
	check("x^0=1","","gap");
	check("1=1+1/x-1/x","","gap");
	check("1/(x-2)=1/(x-2)","x>2");
	check("D_y(D_x((x+y)^4))=12(x+y)^2");
	check("D_a((u-av)^2)=0","u=2;v=0");
	check("D_s(4t³+1)=0");
	check("0≤k<1",String.raw`k=\left|1-4\cdot\frac{1}{2}\right|`,"conflict");
	check("0≤k<1","本题的压缩常数 k=1（临界值）","conflict");
	check("0≤k<1","k∈[0,1]","gap");
	check("x∈(-∞,2]","x=2");
	check("x>0","x≤0","conflict");
	check("x+1<4","x=1/3");
	check("x≥0","x=1;");
	check("f 在 J 上可导","g 在 J 上不可导","unknown");
	check("f 在 J 上可导","f 在 J 上不可导","conflict");
	check("∀ε>0 ∃M ∀t: C","∀t ∀ε>0 ∃M: C","gap");
	check("∀ε>0 ∃M ∀t: C","∀t ∀ε>0 ∃M: B","unknown");
	const Counter=check("a^2-a=0","","conflict");
	assert.match(Counter,/反例：a=-1 时，2 = 0/);
	check("s=0","S=1","unknown");
});

test("generated paired polynomial shifts and substitutions check the kernel off the frozen examples",()=>{
	for(let K=-11;K<=11;K++){
		for(let J=1;J<=7;J++){
			const Expression="(x+("+K+"))*(x+"+J+")=x^2+("+(K+J)+")*x+";
			assert.equal(check_step(Expression+"("+K*J+")").State,"consistent");
			assert.equal(check_step(Expression+"("+(K*J+1)+")").State,"conflict");
			assert.equal(check_step("x*"+J+"="+K,"x="+K+"/"+J).State,"consistent");
		}
	}
});

test("a symbolic gap is not a false conclusion; no sampling success, implicit domain, or evaluation",()=>{
	const G=globalThis as unknown as {__probe?:boolean};
	for(const [Goal,Fact=""] of [
		["x>0","x=0/0"],["x=3","x=f(3)"],["x=x","x=1;x=2"],["x=x","x>2;x≤1"],["x=x","x=1=2"],
		["x>0","x=1;globalThis.__probe=true"],["x>0","x=1（此式不成立）"],["x>0","x=1≈2"],
		["x≤1","y=1"],["AB=BA"],["A(B)=AB"],["NaN=0"],["sin(x)=x"],["1/(1-1)=1"],
		["x/x=0","x=0"],["x²≥0"],["x+2=3","x≈1"],["x=0",String.raw`x=\sqrt{-1}`],["x=0","x=√(3)"],
		["x=1","x=5/2x"],["2^1000000=1"],["(a+b+c+d+e+f)^16=1"],["(".repeat(44)+"1"+")".repeat(44)+"=1"],
		["\\input{secret}=0"],["eval(2)=2"],["x=1"+" ".repeat(321)],["1=1","x=1;x≠1"]
	]){
		assert.equal(check_step(Goal,Fact).State,"unknown",Goal+"/"+Fact);
	}
	assert.equal(G.__probe,undefined);
});

test("strict bounds distinguish strength, overlap and inconsistent domains without changing the subject",()=>{
	for(const [A,B,R] of [
		["0<x≤1","0≤x≤1","stronger"],["0<t<1","t∈(0,1)","same"],["s≥1","s<1","disjoint"],
		["0≤x≤1","1≤x≤2","overlap"],["x>0","X>0","unknown"],["a₁>2","a₁>0","stronger"],
		["s≥0","s>0","weaker"],["x≤1","x<1","weaker"],["x>1/3","x≥0.333333333333","stronger"],
		["空间完备","空间不完备","opposite"],["A 紧","B 非紧","unknown"],["∀u∃v:P","∃v∀u:P","scope"]
	]) { assert.equal(compare_conditions(A,B),R,A+" vs "+B); }
});

test("affine images handle open ends, an interior zero and equal absolute maxima without sampling",()=>{
	for(const [C,F,State] of [
		["0≤k<1","k=|1−30η|，由 0<η<1/15 得 −1<1−30η<1","consistent"],
		["0≤k<1","k=|1−30η|;0<η≤1/15","gap"],
		["0≤k<1","0≤η<1/15;k=|1−30η|","gap"],
		["0<k<1","0<η<1/15;k=|1−30η|","gap"],
		["0<k≤4","k=|2u-6|;1≤u<3","consistent"],
		["k>0","k=2u-6;1≤u<3","conflict"],
		["k>0","k=|4t|;t∈(0,1]","consistent"],
		["0≤k<1","k=|1-2t|，由 0<t≤1 得 -1<1-2t<1","unknown"],
		["0≤k<1","k=|1-2t|;0<y<1","unknown"],
		["0≤k<1","k=1-8t+8t²;0<t<1","unknown"],
		["k=0","k=x/x;x∈[-1,1]","unknown"]
	]) { assert.equal(check_step(C,F).State,State,F); }
});

test("concrete vectors do not turn unrecognized text or a scalar into a vector fact",()=>{
	for(const [C,F,State] of [
		["q≠0","q=(1,-1,2)；B(q,q)=15","consistent"],["q≠0","q=(0,0)","conflict"],
		["q=(1,-1,2)","数据不变，q=(1,-1,2)","consistent"],["q=(1,-1,2)","q=(1,1,2)","conflict"],
		["f∈ℝ³","f=g=(1,4,-1)","consistent"],["f∈ℝ²","f=g=(1,4,-1)","conflict"],
		["q≠0","q=(1,x)","unknown"],["q=0","q=(0,0);q=(0,1)","unknown"],["q≠0","并不是 q=(0,1)","unknown"]
	]) { assert.equal(check_step(C,F).State,State,F); }
});
