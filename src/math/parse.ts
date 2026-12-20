import { notation } from "./notation";

export type Expr=
	|{Kind:"number"|"name";Value:string}
	|{Kind:"neg"|"root"|"abs";Arg:Expr}
	|{Kind:"power";Arg:Expr;Exponent:number}
	|{Kind:"d";Arg:Expr;Variable:string}
	|{Kind:"+"|"-"|"*"|"/";Left:Expr;Right:Expr};

export type Relation="="|"≠"|"<"|"≤"|">"|"≥";
export interface Assertion { Terms:Expr[]; Relations:Relation[]; }
export const variable=/^[a-zA-Zα-ωΑ-Ω](?:_\d{1,4})?$/;
const tokens=/\\(?:frac|sqrt)(?![a-zA-Z])|√|D_[a-zA-Zα-ωΑ-Ω](?:_\d{1,4})?|[a-zA-Zα-ωΑ-Ω](?:_\d{1,4})?|\d+(?:\.\d+)?|[()+\-*/^{}|=<>≤≥≠]|\s+/gy;

function tokenize(Input:string):string[]
{
	if(Input.length>320) { throw Error("算式过长，请只选取其中一步。"); }
	const S=notation(Input);
	// Don't parse a function name as a product of independent letters.
	if(/[a-zA-Z]{4,}|(?:NaN|∞|π|sin|cos|tan|exp|log|min|max|inf|sup|det|abs|lim|ln|lg|Re|Im|tr|ad(?=\s*[(A-Z]))/.test(S.replace(/\\(?:frac|sqrt)/g," ")))
	{ throw Error("有未支持的函数或多字母记号。"); }
	const Result:string[]=[];
	for(let At=0;At<S.length;)
	{
		tokens.lastIndex=At;
		const Hit=tokens.exec(S);
		if(!Hit || Hit[0].length>25 || Result.length>=160) { throw Error("请检查记号，或把长式拆成两步。"); }
		At=tokens.lastIndex;
		if(Hit[0].trim()) { Result.push(Hit[0]); }
	}
	return Result;
}

class Parser
{
	private At=0;
	private Depth=0;
	constructor(private readonly Parts:string[]) {}
	private get token():string { return this.Parts[this.At]??""; }
	private take(Token:string) { if(this.token!==Token) { return false; } this.At++;return true; }

	private group(Open:string,End:string):Expr
	{
		if(!this.take(Open) || ++this.Depth>18) { throw Error("请检查括号或降低嵌套层数。"); }
		const Value=this.sum(End==="|");
		if(!this.take(End)) { throw Error("括号或绝对值符号未配对。"); }
		this.Depth--;return Value;
	}

	private atom():Expr
	{
		const T=this.token;
		if(T==="(") { return this.group("(",")"); }
		if(T==="{") { return this.group("{","}"); }
		if(T==="|") { return {Kind:"abs",Arg:this.group("|","|")}; }
		if(this.take("\\frac")) { return {Kind:"/",Left:this.group("{","}"),Right:this.group("{","}")}; }
		if(this.take("\\sqrt")||this.take("√"))
		{
			const Arg=this.token==="("?this.group("(",")"):this.group("{","}");
			return {Kind:"root",Arg};
		}
		this.At++;
		if(T.startsWith("D_")) { return {Kind:"d",Variable:T.slice(2),Arg:this.group("(",")")}; }
		if(variable.test(T))
		{
			if(this.token==="(" && !["x","y","z","a","b","c","t","s","r"].includes(T))
			{ throw Error("不展开未知函数；实数相乘可显式写 *。"); }
			return {Kind:"name",Value:T};
		}
		if(/^\d{1,12}(?:\.\d{1,12})?$/.test(T)) { return {Kind:"number",Value:T}; }
		throw Error("请填写实数、单字母变量或括号内的式子。");
	}

	private signed():Expr
	{
		const Minus=this.take("-");
		if(!Minus) { this.take("+"); }
		let Arg=this.atom();
		if(this.take("^"))
		{
			const End=this.take("{")?"}":this.take("(")?")":"";
			const Negative=this.take("-"),T=this.token;
			if(!/^\d{1,2}$/.test(T) || Number(T)>16) { throw Error("本地只展开绝对值不超过 16 的整数次幂。"); }
			this.At++;
			if(End && !this.take(End)) { throw Error("请检查指数的括号。"); }
			Arg={Kind:"power",Arg,Exponent:Negative?-Number(T):Number(T)};
		}
		return Minus?{Kind:"neg",Arg}:Arg;
	}

	private product(Bar:boolean):Expr
	{
		let Left=this.signed(),BareDivision=false;
		while(this.token)
		{
			const T=this.token;
			if(this.take("*") || this.take("/"))
			{
				BareDivision=T==="/";
				Left={Kind:T as "*"|"/",Left,Right:this.signed()};
			}
			else if(variable.test(T)||["(","{","\\sqrt","\\frac"].includes(T)||!Bar&&T==="|")
			{
				if(BareDivision)
				{ throw Error("除号后紧接隐式乘法，请加括号标明分母。"); }
				Left={Kind:"*",Left,Right:this.signed()};
			}
			else { break; }
		}
		return Left;
	}
	private sum(Bar:boolean):Expr
	{
		let Left=this.product(Bar);
		while(this.token==="+" || this.token==="-")
		{
			const Kind=this.token as "+"|"-";this.At++;
			Left={Kind,Left,Right:this.product(Bar)};
		}
		return Left;
	}
	parse():Assertion
	{
		const Terms=[this.sum(false)],Relations:Relation[]=[];
		while(this.token)
		{
			if(!/^[=≠<≤>≥]$/.test(this.token) || Relations.length>=6) { throw Error("请用等号或不等号连接两边。"); }
			Relations.push(this.token as Relation);this.At++;
			Terms.push(this.sum(false));
		}
		return {Terms,Relations};
	}
}

export function parse(Input:string) { return new Parser(tokenize(Input)).parse(); }
