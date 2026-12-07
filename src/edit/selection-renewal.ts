import type { ContextSnapshot } from "../prompt";

// A changed document never inherits write approval. Offer a new capture only for a
// complete, verbatim selection with exactly one occurrence in the same document.
export class SelectionRenewal extends Error {
 constructor(readonly Fresh:ContextSnapshot){super("原文已变化；可核对同一笔记中仍然唯一的原选区");}
}
export function renew_selection(s:ContextSnapshot, current:string, version:string):ContextSnapshot|null {
 if(!s.Version||s.Version===version||s.Pair||s.Pdf||s.PdfTarget||s.Kind!=="选区"||s.Mapping!=="源文本"||!s.Selection||s.SelectedTruncated|| (s.Truncated && !(s.SelectedTruncated===false && s.ContextTruncated)))return null;
 const text=s.SelectedText;
 if(!Number.isSafeInteger(s.Selection.From)||s.Selection.From<0||!Number.isSafeInteger(s.Selection.To)||!text.trim()||text.length>12000||s.Selection.To-s.Selection.From!==text.length)return null;
 const from=current.indexOf(text);if(from<0||current.indexOf(text,from+1)>=0)return null;
 const line=current.slice(0,from).split("\n").length-1;
 return {Path:s.Path,Kind:"选区",Mode:s.Mode,Mapping:"源文本",Text:text,SelectedText:text,Selection:{From:from,To:from+text.length},LineStart:line,LineEnd:line+text.split("\n").length-1,FocusLine:line,Heading:"",CapturedAt:new Date().toISOString(),Version:version,Truncated:false,SelectedTruncated:false,ContextTruncated:false};
}
