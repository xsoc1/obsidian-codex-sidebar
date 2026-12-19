// Run with node --import tsx. Optional argument: path to another local checkout
// with dependencies installed. Uses synthetic messages and structural DOM stubs.
import { createRequire } from "node:module";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const project=createRequire(resolve(process.argv[2]??".","package.json"));
const {HistoryRenderState}=project("./src/history-render-state.ts");
const {bind_answer_blocks}=project("./src/quote.ts");
const {markdown_blocks}=project("./src/markdown-blocks.ts");

function history(count)
{
	const messages=[];
	for(let i=0;i<count/2;i++)
	{
		const quote=i%10===1 ? {MessageId:"a"+(i-1),SourceText:"定义",SelectedText:"定义",
			SessionId:"s",SourceTruncated:false,SelectedTruncated:false} : undefined;
		messages.push({Role:"user",Id:"q"+i,TurnId:"t"+i,Text:"这个定义有什么作用？",CompletionStatus:"completed",...(quote?{Quote:quote}:{})},
			{Role:"assistant",Id:"a"+i,TurnId:"t"+i,Text:"若 $x>0$，则 $x^2>0$。".repeat(30),CompletionStatus:"completed"});
	}
	return messages;
}

function navigation(count)
{
	const times=[],scans=[];
	for(let run=0;run<6;run++)
	{
		const messages=history(count),state=new HistoryRenderState();
		state.prepare(messages,messages.slice(-12),null);
		for(let i=0;i<20;i++)
		{
			const id="new"+i,root="a"+(10*(i%12));
			const q={Role:"user",Id:"u"+id,Text:"请解释这一步",TurnId:id,
				Quote:{SessionId:"s",MessageId:root,SelectedText:"定义",SourceText:"定义",SourceTruncated:false,SelectedTruncated:false}};
			const a={Role:"assistant",Id:"a"+id,Text:"解释",TurnId:id,Phase:"final_answer"};
			const before=state.Stats.NavigationScans;
			messages.push(q,a);
			const visible=messages.slice(-12);
			const start=performance.now();
			state.prepare(messages,visible,id);
			a.CompletionStatus="completed";q.CompletionStatus="completed";
			state.invalidate([q.Id,a.Id]);state.prepare(messages,visible,null);
			const elapsed=performance.now()-start;
			assert.equal(state.Followups.get(root).LatestId,a.Id);
			if(run) { times.push(elapsed);scans.push(state.Stats.NavigationScans-before); }
		}
	}
	times.sort((a,b)=>a-b);
	return {count,medianMs:times[49],p95Ms:times[94],maxRows:Math.max(...scans),samples:times.length};
}

function formulas(withPositions)
{
	let reads=0;
	const text=Array.from({length:160},(_,i)=>"由第 "+i+" 步可得下式。\n\n$$\nx_{"+i+"}=y^2+"+i+"\n$$").join("\n\n");
	const nodes=markdown_blocks(text).map(b=>({
		tagName:b.Kind==="math"?"DIV":"P",textContent:b.Text,dataset:{},classList:{contains:()=>false},matches:()=>false,
		querySelector(s){reads++;return b.Kind==="math"&&s!=="table"?{}:null;},
		getAttribute(){return withPositions?(b.LineStart+1)+":1-"+(b.LineEnd+1)+":3":null;}
	}));
	nodes.splice(3,0,{tagName:"SECTION",textContent:"widget",dataset:{},classList:{contains:()=>false},matches:()=>false,querySelector:()=>null});
	const root={children:nodes,dataset:{},querySelectorAll:()=>nodes.filter(n=>n.dataset.codexAnswerBlock)};
	const times=[];
	for(let i=0;i<14;i++)
	{
		reads=0;
		const start=performance.now();
		bind_answer_blocks(root,text,"b");
		if(i>=4) { times.push(performance.now()-start); }
	}
	times.sort((a,b)=>a-b);
	const mapped=nodes.filter(n=>n.dataset.codexAnswerBlock).length;
	assert.equal(mapped,withPositions?320:160);
	return {withPositions,reads,medianMs:(times[4]+times[5])/2,mapped};
}

console.log(JSON.stringify({navigation:[240,4000,10000].map(navigation),formulas:[true,false].map(formulas)},null,2));
