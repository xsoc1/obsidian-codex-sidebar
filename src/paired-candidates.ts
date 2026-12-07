import type { App, TFile } from "obsidian";
import { version_of } from "./edit/document";
import { markdown_blocks } from "./markdown-blocks";
import { safe_source_path } from "./safe-source-path";
import { type ReadingExcerpt } from "./paired-reading";

function terms(S: string): Set<string>
{
	const T = new Set<string>();
	for(const [W] of S.toLowerCase().slice(0,2400).matchAll(/[a-z0-9_]{2,}|[\u3400-\u9fff]+/g))
	{
		if(/^[\u3400-\u9fff]/.test(W)) { for(let I=0; I+1<W.length; I++) { T.add(W.slice(I,I+2)); } } else { T.add(W); }
	}
	return T;
}
const Generic = new Set("比较 对比 对照 原文 两段 指出 解释 区别 差异 相同 不同 什么 哪些 这里 这个 这段 一个 笔记 定义 条件 请问 the and for with that this".split(" "));
function score(Q: Set<string>, S: string): number { let N=0; for(const W of terms(S)) { if(!Generic.has(W) && Q.has(W)) { N++; } } return N; }
export async function reading_candidates(AppValue: App, A: ReadingExcerpt, Question: string): Promise<ReadingExcerpt[]>
{
	const Root=AppValue.vault.getFileByPath(A.Path); if(!Root) { throw Error("甲段文件不存在"); }
	const Q=terms(Question+" "+A.Text), Pool=new Map<string,{File:TFile;Linked:boolean}>();
	const offer=(File:TFile|null, Linked:boolean) =>
	{
		if(!File || File.extension!=="md" || File.path===A.Path || File.stat.size>512*1024 || Pool.has(File.path)) { return; }
		try { safe_source_path(File.path); } catch { return; }
		Pool.set(File.path,{File,Linked});
	};
	for(const L of (AppValue.metadataCache.getFileCache(Root)?.links ?? []).slice(0,100)) { const Target=L.link.split("#")[0]; if(Target) { offer(AppValue.metadataCache.getFirstLinkpathDest(Target, A.Path), true); } }
	for(const Child of (Root.parent?.children ?? [])) { if("extension" in Child) { offer(Child as TFile,false); } }
	const Files=[...Pool.values()].map(X=>({...X,S:score(Q,X.File.basename+" "+(AppValue.metadataCache.getFileCache(X.File)?.headings ?? []).slice(0,24).map(H=>H.heading).join(" "))})).sort((X,Y)=>Number(Y.Linked)-Number(X.Linked)||Y.S-X.S||X.File.path.localeCompare(Y.File.path));
	const Result:ReadingExcerpt[]=[], Leaves=AppValue.workspace.getLeavesOfType("markdown");
	for(const {File,Linked} of Files.slice(0,3))
	{
		const Open=Leaves.map(L=>L.view as unknown as {file?:TFile;getViewData?:()=>string}).filter(V=>V.file?.path===File.path && typeof V.getViewData==="function");
		const Buffers=[...new Set(Open.map(V=>V.getViewData!()))]; if(Buffers.length>1) { continue; }
		const Path=File.path, Text=Buffers[0] ?? await AppValue.vault.cachedRead(File); if(Path!==File.path || Text.length>512*1024) { continue; }
		const Lines=Text.split("\n"); let Begin=0; if(/^---\s*$/.test(Lines[0])) { const End=Lines.findIndex((L,I)=>I>0 && /^(?:---|\.\.\.)\s*$/.test(L)); if(End<0) { continue; } Begin=End+1; }
		let Heading=""; const Parts=markdown_blocks(Text).flatMap(B=>
		{
			if(B.LineStart<Begin) { return []; }
			if(B.Kind==="heading") { Heading=B.Text; return []; }
			if(!B.Closed || !["paragraph","math","callout","list","table"].includes(B.Kind) || B.Text.length>1600 || B.Text.trim().length<3) { return []; }
			const Relevance=score(Q,B.Text)*2+score(Q,Heading);
			return Linked || Relevance>0 ? [{B,S:Relevance}] : [];
		}).sort((X,Y)=>Y.S-X.S||X.B.From-Y.B.From).slice(0,2);
		if(!Parts.length) { continue; }
		const Version=await version_of(Text), CapturedAt=new Date().toISOString();
		for(const {B} of Parts) { Result.push({Path,Text:B.Text,Version,CapturedAt,LineStart:B.LineStart,LineEnd:B.LineEnd,From:B.From,To:B.To,Mapping:"源文本"}); }
	}
	return Result;
}
