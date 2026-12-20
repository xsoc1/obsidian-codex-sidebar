export const MathNavigationPolicy = [
	"数学伴读中优先按末尾 math 协议标明实际读过的前提、应用和跨页对象。边按前提指向使用处，不再另写重复的关系图或箭头行。",
	"数学依据导航：保留原文编号。若有多个实际前提，在解释中用简短自然句写明“由…和…得到…”或“定理…用到引理…和引理…”等依赖，逐项指明出处，再说明各项用在哪里。保留分支。只有线性依赖需要回查时，在末尾另起一行列出，例如：",
	"依据：引理 3.1（PDF 第 42 页） → 定理 3.3（PDF 第 57 页） → 式 (5.8)（PDF 第 103 页）",
	"示例中的编号与页码均为占位，不得照抄。PDF 必须逐项注明本轮读过的实际页，Markdown 用材料原有条目名如“定义 8.1 → 定理 8.4 → 式 (8.5)”。不要用书签、旧提示或猜测代替核对，不虚构依赖，不串联平行条件。无明确链条、只需单步或用户限制形式时省略。"
].join("\n");

// Numbered mathematical objects, not an inference about a statement's truth.
// Keep the kind: Definition 2.1, Theorem 2.1 and its proof are different nodes.
const Names:Record<string,string>={
	definition:"定义",def:"定义",theorem:"定理",thm:"定理",lemma:"引理",proposition:"命题",
	corollary:"推论",proof:"证明",example:"例",exercise:"练习",equation:"式",eq:"式",
	公式:"式",方程:"式",习题:"练习",例题:"例"
};
const Token=/(?:定义|定理|条件|假设|公理|性质|证明|命题|引理|推论|例题?|习题|练习|公式|方程|式|\b(?:definition|def|theorem|thm|lemma|proposition|corollary|proof|example|exercise|equation|eq)\b\.?)[ \t\u00a0]*[（(]?[ \t]*[0-9０-９]+(?:[.．][0-9０-９]+){0,5}[a-z]?(?![0-9０-９a-z]|[.．][0-9０-９])[ \t]*[）)]?(?:的证明)?/gi;
const Named=/^[\p{L}][\p{L}\p{M}\-–—· ]{0,38}(?:定理|引理|原理|不等式|公理|公式|判别法|法则|定义)$/u;

// Printed section numbers are part of the identifier. Never collapse
// “§5 Theorem II” and “§6 Theorem II” into a generic theorem 2.
const TrailingSection=/\b(theorem|lemma|proposition|corollary|definition|example|equation)[ \t]+([IVXLCDM]{1,9})[,，][ \t]*§[ \t]*(\d+(?:\.\d+)*)(?![a-z0-9]|\.\d)/gi;
export function* trailing_sections(Text:string)
{
	for(const M of Text.matchAll(TrailingSection))
	{
		const Title=M[1][0].toUpperCase()+M[1].slice(1).toLowerCase();
		const Label="§"+M[3]+" "+Title+" "+M[2].toUpperCase();
		if(Label.length<=72) { yield {Raw:M[0],At:M.index!,Label}; }
	}
}
export function section_first(Label:string)
{
	if(!Label.includes("§") || Label.length>72) { return Label; }
	const Item=trailing_sections(Label).next().value;
	return Item?.Raw===Label?Item.Label:Label;
}

export function printed_at(Text:string,Label:string)
{
	if(!Label) { return -1; }
	let At=Text.indexOf(Label);
	while(At>=0)
	{
		const Next=Text.slice(At+Label.length,At+Label.length+2);
		if(!/[a-z0-9]$/i.test(Label) || !/^[a-z0-9]|\.\d/i.test(Next)) { return At; }
		At=Text.indexOf(Label,At+Label.length);
	}
	return -1;
}

export function extended_heading(Label:string):boolean
{
	return Label.length<=72 && /^§\s*\d+(?:\.\d+)*(?:\s+(?:theorem|lemma|proposition)\s+[IVXLCDM]{1,9}[,，]\s*(?:remark|corollary))?$/i.test(Label);
}
export function printed_heading(Label:string):boolean
{
	if(extended_heading(Label)) { return true; }
	return Label.length<=72 && /^(?:§\s*\d+(?:\.\d+)*[,，]?\s*)?(?:(?:theorem|lemma|corollary|proposition|definition|example|equation|定理|引理|命题|例|式)\s*\(?[IVXLCDM]{1,9}\)?|(?:definition|theorem|lemma|corollary) of [\p{L}][\p{L} '-]{1,44}|remark)$/iu.test(Label);
}

export function math_label(Input:string):string|undefined
{
	const S=Input.normalize("NFKC").replace(/\s+/g," ").trim();
	if(S.length>72 || !S) { return; }
	const TokenMatch=S.match(Token)?.[0];
	if(TokenMatch!==S) { return Named.test(S)?S:undefined; }
	const Parts=/^([^\s\d(.]+)\.? *\(? *(\d+(?:\.\d+)*[a-z]?) *\)?(的证明)?$/i.exec(S);
	if(!Parts) { return; }
	const Kind=Object.hasOwn(Names,Parts[1].toLowerCase()) ? Names[Parts[1].toLowerCase()] : Parts[1];
	return Kind+" "+Parts[2]+(Parts[3]??"");
}

// Names must also resolve to an actual source heading or page citation.
// Only split on 和/与 after a completed title (e.g. 调和函数极值原理).
export function named_mentions(Text:string):string[]
{
	const Items=Text.replace(/[（(]\s*PDF\s*第\s*\d+\s*页\s*[）)]/gi,"").replace(/\*\*/g,"")
		.split(/[\n：:，,、。；;→|\[\]]|(?:由|从|根据|应用|利用|结合|得到|推出|得出|依赖于?|用到|使用|可得)|(?<=定理|原理|法则|引理|不等式|公理|定义)[与和及]/);
	return Items.map(T=>T.trim()).filter(T=>T.length<=60 && Named.test(T));
}

export function* math_tokens(Text:string)
{
	for(const M of Text.matchAll(Token))
	{
		let Raw=M[0].trimEnd();
		if(/[）)]$/.test(Raw) && !/[（(]/.test(Raw)) { Raw=Raw.slice(0,-1).trimEnd(); }
		const Label=math_label(Raw);
		if(Label) { yield {Label,Raw,At:M.index!}; }
	}
}

export function clean_heading(Line:string):string
{
	return Line.replace(/^\s*(?:>\s*)*(?:#{1,6}\s*)?(?:\[![\w-]+\][-+]?\s*)?(?:\*\*|__)?\s*/,"");
}

export function heading_label(Line:string):string|undefined
{
	const S=clean_heading(Line).slice(0,160);
	const Tag=/\\tag\*?\{\s*(\d+(?:\.\d+)*[a-z]?)\s*\}/i.exec(Line);
	if(Tag) { return "式 "+Tag[1]; }
	const First=math_tokens(S).next().value;
	if(First?.At===0) { return First.Label; }
	return math_label(S.split(/[:：*（(]/)[0]);
}

// Extract only declarations, not arbitrary uses like “由定理 2.4 可知”.
// A short excerpt after a heading makes a preview useful on its own.
export function declarations(Text:string, Wanted:ReadonlySet<string>)
{
	const Found:{Label:string; Quote:string; From:number}[]=[];
	if(!Wanted.size) { return Found; }
	let Fence="",From=0;
	for(const Raw of Text.split("\n"))
	{
		const Line=Raw.trimEnd(), Start=From;
		From+=Raw.length+1;
		const Mark=/^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(Line)?.[1];
		if(Mark) { if(!Fence) { Fence=Mark; } else if(Mark.startsWith(Fence)) { Fence=""; } continue; }
		if(Fence || !Line) { continue; }
		const Label=heading_label(Line);
		if(!Label || !Wanted.has(Label)) { continue; }
		// Preserve CRLF and blank-line whitespace in the exact source range.
		const Section=Text.slice(Start,Start+512).split(/\n(?=[ \t]*(?:#{1,6}\s|> ?\[!|`{3}|~~~))/)[0];
		const [,SecondBreak]=Section.matchAll(/\n(?:[ \t]*\r?\n)+/g);
		const Quote=Section.slice(0,SecondBreak?.index).trimEnd();
		if(Quote.trim()) { Found.push({Label,Quote,From:Start}); }
		if(Found.length>=48) { break; }
	}
	return Found;
}

const Prefix=/^\s*(?:[-*]\s+)?(?:\*\*)?(?:依据|依据链|推导依据|引用链|依赖关系)\s*[:：](?:\*\*)?\s*/;
// A combined citation does not tell us which page holds which item.
// Require independent citations for the theorem and proof in the answer.
export function joint_proof(Step:string)
{
	const M=/^((?:定理|引理|命题|推论)\s*\d+(?:\.\d+)*[a-z]?)(\s*[及与和]其?证明)([ \t]*[（(]\s*PDF\s*第\s*(\d+)\s*[、,，]\s*(\d+)\s*页\s*[）)])/i.exec(Step);
	if(!M || M[4]===M[5]) { return; }
	const Label=math_label(M[1]);
	if(Label) { return {Label,Proof:Label+"的证明",Pages:[Number(M[4]),Number(M[5])],Join:M[2],Suffix:M[3],Length:M[0].length}; }
}

export function math_chain(Line:string):string[]|undefined
{
	if(!Prefix.test(Line) || Line.length>1000) { return; }
	const Steps=Line.replace(Prefix,"").replace(/[。.]$/,"").split(/\s*(?:→|->)\s*/);
	if(Steps.length<2 || Steps.length>8) { return; }
	const Labels:string[]=[];
	for(const Step of Steps)
	{
		const Pair=joint_proof(Step);
		if(Pair && Pair.Length===Step.length)
		{
			if(Labels.includes(Pair.Label) || Labels.includes(Pair.Proof)) { return; }
			Labels.push(Pair.Label,Pair.Proof);
			continue;
		}
		const Text=Step.replace(/\*\*/g,"").replace(/^\[\[[^|\]]+\.pdf#page=\d+\|(.+)\]\]$/i,"$1")
			.replace(/[（(]?\s*PDF\s*第\s*\d+\s*页\s*[）)]?/gi,"").trim();
		const Label=math_label(Text);
		if(!Label || Labels.includes(Label)) { return; }
		Labels.push(Label);
	}
	return Labels.length<=8 ? Labels : undefined;
}

export function answer_labels(Answer:string):Set<string>
{
	const Labels=new Set<string>();
	for(const {Label} of math_tokens(Answer))
	{
		Labels.add(Label);
		if(Labels.size===24) { break; }
	}
	if(Answer.includes("依据") || Answer.includes("引用链") || Answer.includes("依赖关系"))
	{
		for(const Line of Answer.split("\n"))
		{
			for(const Label of math_chain(Line)??[]) { if(Labels.size<24) { Labels.add(Label); } }
		}
	}
	if(Labels.size<24)
	{
		for(const T of named_mentions(Answer)) { Labels.add(T);if(Labels.size>=24) { break; } }
	}
	return Labels;
}
