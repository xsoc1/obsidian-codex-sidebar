import { compact } from "../notation";
import { conflict, gap, verified, type System } from "./outcome";

// An element has one of at most 256 unary predicate types. Universal
// clauses restrict the types a nonempty domain may contain. Each existential
// may have its own witness. This small-model construction is exact for
// the accepted fragment (no equality, functions, or nested quantifiers).
const All=(1n<<256n)-1n;
const Masks=Array.from({length:8},(_,K)=>{
	let Mask=0n;
	for(let I=0;I<256;I++) { if(I&(1<<K)) { Mask|=1n<<BigInt(I); } }
	return Mask;
});
interface Formula { Some:boolean; Mask:bigint; }
const negate=(F:Formula)=>({Some:!F.Some,Mask:All^F.Mask});

function symbols(Text:string)
{
	return compact(Text.replace(/\\(?:implies|to|rightarrow)\b|⇒|->/g,"→")
		.replace(/\\(?:iff|leftrightarrow)\b|⇔|<→/g,"↔").replace(/\\(?:neg|lnot)\b/g,"¬")
		.replace(/\\(?:wedge|land)\b/g,"∧").replace(/\\(?:vee|lor)\b/g,"∨"));
}
export function logical_goal(Goal:string)
{
	const S=symbols(Goal);
	return /[∀∃∧∨→↔¬]/.test(S) || /^[A-Z](?:_\d+)?$/.test(S);
}

class Parser
{
	private At=0;
	constructor(private Text:string,private Names:string[],private Bound?:string) {}
	private take(S:string)
	{
		if(!this.Text.startsWith(S,this.At)) { return false; }
		this.At+=S.length;return true;
	}
	private literal(Depth:number):bigint
	{
		if(Depth>24) { throw Error("请简化逻辑式的嵌套。"); }
		if(this.take("¬")) { return All^this.literal(Depth+1); }
		if(this.take("("))
		{
			const M=this.expression(0,Depth+1);
			if(!this.take(")")) { throw Error("逻辑式的括号不匹配。"); }
			return M;
		}
		const Name=/^[A-Z](?:_\d{1,3})?/.exec(this.Text.slice(this.At))?.[0];
		if(!Name) { throw Error("逻辑项使用单个大写字母，量词只支持一个变元的一元谓词。"); }
		this.At+=Name.length;
		if(this.Bound && !this.take("("+this.Bound+")")) { throw Error("谓词必须只作用于本行量词所绑定的变量。"); }
		if(!this.Names.includes(Name)) { this.Names.push(Name); }
		if(this.Names.length>8) { throw Error("请把证明拆成至多八个不同命题或谓词的小段。"); }
		return Masks[this.Names.indexOf(Name)];
	}
	private expression(Precedence:number,Depth:number):bigint
	{
		let A=this.literal(Depth);
		let Iff=false;
		while(this.At<this.Text.length)
		{
			const Op=this.Text[this.At],P="↔→∨∧".indexOf(Op)+1;
			if(P<=Precedence) { break; }
			if(Op==="↔" && Iff) { throw Error("连续的等价符号要分行或加括号。"); }
			if(Op==="↔") { Iff=true; }
			this.At++;
			const B=this.expression(Op==="→"?P-1:P,Depth+1);
			switch(Op)
			{
				case "∧":A&=B;break;
				case "∨":A|=B;break;
				case "→":A=(All^A)|B;break;
				case "↔":A=All^(A^B);break;
			}
		}
		return A;
	}
	parse()
	{
		const Mask=this.expression(0,0);
		if(this.At!==this.Text.length) { throw Error("逻辑式中有未识别的记号。"); }
		return Mask;
	}
}

export class Logic implements System
{
	private Names:string[]=[];
	private Facts:Formula[]=[];
	private Unary?:boolean;
	branch()
	{
		const L=new Logic();
		L.Names=this.Names.slice();L.Facts=this.Facts.slice();L.Unary=this.Unary;
		return L;
	}
	private read(Text:string)
	{
		const S=symbols(Text);
		const Prefix=/^(¬?)([∀∃])([a-z])[:,]?/.exec(S);
		if(this.Unary!==undefined && this.Unary!==!!Prefix) { throw Error("不能混用无量词的命题和带量词的谓词。"); }
		this.Unary=!!Prefix;
		const Formula={Some:Prefix?.[2]==="∃",Mask:new Parser(S.slice(Prefix?.[0].length??0),this.Names,Prefix?.[3]).parse()};
		return Prefix?.[1]?negate(Formula):Formula;
	}
	private model(Facts:Formula[])
	{
		const Allowed=Facts.filter(F=>!this.Unary||!F.Some).reduce((A,F)=>A&F.Mask,All);
		if(!Allowed) { return; }
		const Need=Facts.filter(F=>this.Unary&&F.Some).map(F=>F.Mask&Allowed);
		if(Need.includes(0n)) { return; }
		const Types=new Set((Need.length?Need:[Allowed]).map(M=>M&-M));
		return [...Types].map((Bit,I)=>{
			const Name=this.Unary?"元素 "+(I+1)+"：":"";
			return Name+this.Names.map((N,K)=>N+"="+(Masks[K]&Bit?"真":"假")).join("，");
		}).join("；");
	}
	assume(Text:string) { this.Facts.push(this.read(Text)); }
	consistent()
	{
		return this.model(this.Facts)===undefined?conflict("这些逻辑前提不能同时为真。"):verified("存在满足条件的解释。");
	}
	prove(Text:string)
	{
		const Goal=this.read(Text),Counter=this.model([...this.Facts,negate(Goal)]);
		if(Counter!==undefined) { return conflict("存在满足前提但使这一步为假的解释。",Counter); }
		this.Facts.push(Goal);
		return verified(this.Unary?"已逐类核对，存在量词可由不同元素作证。":"没有使前提为真而此步为假的赋值。");
	}
	coverage(Guards:string[])
	{
		const Counter=this.model([...this.Facts,...Guards.map(S=>negate(this.read(S)))]);
		return Counter===undefined?verified("已覆盖所有情形。"):gap("存在未覆盖的情形。",Counter);
	}
}
