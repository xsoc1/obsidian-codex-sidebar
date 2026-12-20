import { notation } from "../notation";
import { parse } from "../parse";

// A foldable Obsidian callout remains readable with the plugin disabled.
// Only a single, explicitly labelled block is eligible; never extract a
// convenient subset of an incomplete answer or a fenced code example.
const Marker=/^\s*>\s*\[!(?:example|note|info)\][+-]?\s*(?:核验推导|逐步核验)\s*$/iu;
export function proof_block(Text:string)
{
	if(Text.length>96000 || !/(?:核验推导|逐步核验)/.test(Text)) { return; }
	const Lines=Text.split(/\r?\n/);
	let Fence="",Found:string|undefined;
	for(let I=0;I<Lines.length;I++)
	{
		const Mark=/^\s*(?:>\s*)*([\x60~]{3,})/.exec(Lines[I])?.[1];
		if(Mark) { Fence=!Fence?Mark:Mark.startsWith(Fence)?"":Fence;continue; }
		if(Fence || !Marker.test(Lines[I])) { continue; }
		if(Found!==undefined) { return; }
		const Block:string[]=[];
		while(I+1<Lines.length && /^\s*>/.test(Lines[I+1]))
		{
			const L=Lines[++I];
			if(Marker.test(L) || Block.length>=48) { return; }
			Block.push(L.replace(/^\s*>\s?/,""));
		}
		Found=Block.join("\n").trim();
	}
	if(Found && Found.length<=4800 && /^(?:目标|求证|欲证|要证)\s*[:：]/m.test(Found)) { return Found; }
}

// Convert a single complete chain to a visible list of adjacent checks and
// the endpoint claim. Never infer missing conditions or join separate rows.
export function chain_text(Raw:string)
{
	if(Raw.length>3200) { return; }
	let S=Raw.trim();
	if(S.startsWith("\\[")&&S.endsWith("\\]")) { S=S.slice(2,-2).trim(); }
	const Display=/^\$\$([^$]+)\$\$$/.exec(S);
	if(Display) { S=Display[1].trim(); }
	const Align=/^\\begin\{(aligned|align\*?)\}([\s\S]*?)\\end\{\1\}$/.exec(S);
	if(Align)
	{
		const Lines=Align[2].trim().split(/\\\\/).map(L=>notation(L.replace(/&(?=\s*(?:[=<>≤≥]|\\(?:le|ge)))/g,"")));
		if(Lines.slice(1).some(L=>!/^([=<>≤≥])/.test(L))) { return; }
		S=Lines.join(" ");
	}
	else if(/\n/.test(S)) { return; }
	const T=notation(S).split(/([=<>≤≥])/);
	if(T.length<5 || T.length>41 || /[\x60$→∃∀]/.test(T.join(""))) { return; }
	const Steps:string[]=[];
	let Less=false,Greater=false,Strict=false;
	try
	{
		for(let I=1;I<T.length;I+=2)
		{
			const R=T[I];
			Less||=R==="<"||R==="≤";Greater||=R===">"||R==="≥";Strict||=R==="<"||R===">";
			if(Less && Greater) { return; }
			const Step=T[I-1].trim()+" "+R+" "+T[I+1].trim();
			if(parse(Step).Relations.length!==1) { return; }
			Steps.push(Step);
		}
	}
	catch { return; }
	const R=Less?(Strict?"<":"≤"):Greater?(Strict?">":"≥"):"=";
	const Goal=T[0].trim()+" "+R+" "+T.at(-1)!.trim();
	return ["目标："+Goal,...Steps,Goal].join("\n");
}

export function proof_input(Raw:string)
{
	const Body=Raw.trim();
	const Block=proof_block(Body);
	if(Block && Marker.test(Body.split("\n")[0]) && Body.split("\n").every(L=>/^\s*>/.test(L))) { return Block; }
	return chain_text(Body)??Body;
}
