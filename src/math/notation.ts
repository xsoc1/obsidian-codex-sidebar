// Only normalize notational variants. In particular, x², x₂, x2 and X
// are different inputs. This text is never passed to a script engine.
const Greek="alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon phi chi psi omega".split(" ");
const Commands:Record<string,string>={
	le:"≤",leq:"≤",leqslant:"≤",ge:"≥",geq:"≥",geqslant:"≥",ne:"≠",neq:"≠",lt:"<",gt:">",in:"∈",
	cdot:"*",times:"*",div:"/",lvert:"|",rvert:"|",vert:"|",lVert:"∥",rVert:"∥",Vert:"∥",
	left:"",right:"",displaystyle:"",quad:" ",qquad:" ",dfrac:"\\frac",tfrac:"\\frac",
	forall:"∀",exists:"∃",sum:"∑",max:"max",min:"min",inf:"inf",sup:"sup",infty:"∞",varepsilon:"ε"
};
for(const [I,Name] of Greek.entries())
{
	const Letter="αβγδεζηθικλμνξοπρστυφχψω"[I];
	Commands[Name]=Letter;
	Commands[Name[0].toUpperCase()+Name.slice(1)]=Letter.toUpperCase();
}

export function notation(Text:string)
{
	return Text.trim().replace(/^\$\$?([^$]+?)\$\$?$/,"$1")
		.replace(/[⁰¹²³⁴-⁹]+/g,V=>"^"+V.normalize("NFKC")).replace(/[₀-₉]+/g,V=>"_"+V.normalize("NFKC"))
		.replace(/[！-～]/gu,V=>String.fromCharCode(V.charCodeAt(0)-0xfee0))
		.replace(/\\(?:[a-zA-Z]+|[,;:! ])|\\\|/g,(Raw:string)=>{
			const C=Raw.slice(1);
			return C==="|"?"∥":/^[,;:! ]$/.test(C)?" ":Object.hasOwn(Commands,C)?Commands[C]:Raw;
		})
		// Unbraced TeX fraction arguments consume one token each, not the
		// whole decimal that a plain-text number tokenizer would consume.
		.replace(/\\frac\s*(\d)\s*(\d)(?![\d.])/g,"\\frac{$1}{$2}")
		.replace(/\\frac\s*(\d)\s*(?=\{)/g,"\\frac{$1}")
		.replace(/\\frac\s*(\{[^{}]+\})\s*(\d)(?![\d.])/g,"\\frac$1{$2}")
		.replace(/[−–]/g,"-").replace(/[×·]/g,"*").replace(/÷/g,"/").replace(/[∣]/g,"|").replace(/‖/g,"∥")
		.replace(/<=/g,"≤").replace(/>=/g,"≥").replace(/!=/g,"≠").replace(/_\{(\d+)\}/g,"_$1")
		.replace(/\\mathbb\{R\}/g,"ℝ").trim().replace(/[。；;]$/,"");
}

export function compact(Text:string) { return notation(Text).replace(/\s+/gu,""); }

export interface Quantifier { Kind:"∀"|"∃"; Variable:string; Range:string; }
export function quantified(S:string)
{
	let Rest=compact(S);
	const Order:Quantifier[]=[];
	while(Order.length<16)
	{
		const Match=/^([∀∃])([a-zA-Zα-ωΑ-Ω](?:_\d+)?)([<≤=≥>∈][^∀∃,:;]{1,32})?[,;]?/.exec(Rest);
		if(!Match) { break; }
		Order.push({Kind:Match[1] as "∀"|"∃",Variable:Match[2],Range:Match[3]??""});
		Rest=Rest.slice(Match[0].length);
	}
	return {Order,Body:Rest.replace(/^:/,"")};
}

export function format_order(Order:readonly Quantifier[])
{
	return Order.map(Q=>Q.Kind+Q.Variable+Q.Range).join(" ");
}
