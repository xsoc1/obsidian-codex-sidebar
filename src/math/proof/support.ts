import { constant, type Poly } from "../algebra";
import {key,negative,normalize,reverse,type Test} from "./linear";

// An optional, independently checked short explanation after the solver
// has established a step. Present only an exact combination; if the
// certificate is longer, keep the solver's actual decision method.
function positive(T:Test):Test
{
	return T.R==="<"||T.R==="≤"?{P:negative(T.P),R:reverse[T.R]}:T;
}

function write(T:Test)
{
	const Terms:string[]=[];
	for(const [K,V] of T.P)
	{
		const A=V<0n?-V:V;
		const Coeff=K && A===1n?"":String(A);
		const Sign=V<0n?"−":Terms.length?"+":"";
		Terms.push(Sign+Coeff+K.replaceAll(":","·"));
	}
	return Terms.join("")+T.R+"0";
}
function combine(A:Test,B:Test,Product:boolean):Test
{
	const P:Poly=new Map();
	const add=(K:string,V:bigint)=>{
		const N=(P.get(K)??0n)+V;
		if(N) { P.set(K,N); } else { P.delete(K); }
	};
	if(Product)
	{
		for(const [I,V] of A.P) for(const [J,W] of B.P)
		{
			const K=I&&J?(I+":"+J).split(":").sort().join(":"):I||J;
			add(K,V*W);
		}
	}
	else { for(const [K,V] of [...A.P,...B.P]) { add(K,V); } }
	const Equal=Product?A.R==="="||B.R==="=":A.R==="="&&B.R==="=";
	const Strict=Product?A.R===">"&&B.R===">":A.R===">"||B.R===">";
	return {P,R:Equal?"=":Strict?">":"≥"};
}

export function short_reason(Facts:Test[],Goal:Test)
{
	if(Goal.R==="≠"||constant(Goal.P)||Goal.P.size>6) { return; }
	const Target=positive(Goal),Wanted=key(normalize(Target.P));
	const Lines=Facts.filter(F=>F.R!=="≠"&&F.P.size<=4&&!constant(F.P)).slice(-8).map(positive);
	for(let I=Lines.length-1;I>=0;I--)
	{
		const A=Lines[I];
		for(let J=I;J>=0;J--)
		{
			const B=Lines[J];
			for(const Product of [false,true])
			{
				if(!Product && I===J) { continue; }
				const C=combine(B,A,Product);
				if(C.R!==Target.R || key(normalize(C.P))!==Wanted) { continue; }
				const P=write(B),Q=write(A),Result=write(C);
				if(P.length+Q.length+Result.length>90) { continue; }
				return "把 "+P+" 和 "+Q+(Product?" 相乘，得到 ":" 相加，得到 ")+Result+"。";
			}
		}
	}
}
