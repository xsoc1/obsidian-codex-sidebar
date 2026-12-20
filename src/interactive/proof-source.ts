import { text_identity } from "../markdown-blocks";
import type { ChatMessage } from "../history";
import type { AnswerQuote } from "../prompt";
import { proof_block } from "../math/proof/markdown";

export function selected_proof(Quote:AnswerQuote,Session:string,Messages:readonly ChatMessage[])
{
	const M=Messages.find(V=>V.Id===Quote.MessageId&&V.Role==="assistant");
	if(!M || Quote.SessionId!==Session || Quote.SourceStatus!=="completed" || Quote.SelectedTruncated ||
		!Quote.SourceVersion || Quote.SourceVersion!==text_identity(M.Text))
	{ throw Error("回答发生变化或选段不完整，请重新选择。"); }
	// Rendered math can omit operators in clipboard text. Prefer a verified
	// source range, and explicitly name the full blocks the reader will see.
	if(Quote.Mapping==="source-blocks" && Quote.SourceBlocks?.length)
	{
		const Start=Quote.SourceBlocks[0].From,End=Quote.SourceBlocks.at(-1)!.To;
		if(Start>=0 && End<=M.Text.length && Start<End && Quote.SourceBlocks.every(B=>M.Text.slice(B.From,B.To)===B.Text))
		{ return {Text:M.Text.slice(Start,End),Origin:"选区所在的完整原段 · 可编辑"}; }
	}
	return {Text:Quote.SelectedText,Origin:"选中的显示文字 · 请核对公式"};
}

export function proof_actions(Card:HTMLElement,User:ChatMessage,Answer:string,Open:(S:string,Origin:string)=>void)
{
	const Source=User.Quote??User.Context;
	const Input=Source && !Source.SelectedTruncated && (User.Quote||User.Context?.Kind==="选区")?Source.SelectedText:"";
	const Include=/^(?:请|帮我)?(?:检查|验算|核对|核验|复核)/.test(User.Text);
	const Match=/^(?:目标|求证|欲证|要证)\s*[:：]/m;
	const Prompt=User.Text.replace(/^(?:请|帮我)?(?:检查|验算|核对|核验|复核)(?:以下|这段)?(?:推导|证明)?\s*[：:]?\s*\n/,"");
	const Reader=Include && Match.test(Prompt)?Prompt:Include&&Match.test(Input)?Input:"";
	const Model=proof_block(Answer);
	if((!Reader || Reader.length>4800) && !Model) { return; }
	const Bar=Card.createDiv({cls:"codex-proof-entry"});
	const choice=(Label:string,Text:string,Origin:string)=>{
		const B=Bar.createEl("button",{text:Label,attr:{type:"button"}});
		B.addEventListener("click",()=>Open(Text,Origin));
	};
	if(Reader && Reader.length<=4800) { choice("核验原推导",Reader,"原问题中的推导"); }
	if(Model && Model!==Reader) { choice("核验回答中的推导",Model,"来自回答 · 请先核对题设与目标"); }
}
