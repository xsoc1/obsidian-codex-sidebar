import test from "node:test";
import assert from "node:assert/strict";
import { entry_text, note_receipt, read_failure, record_read, reading_summary, valid_log } from "../src/reading-log";
import { history_items, type ChatMessage } from "../src/history";
import { HistoryRenderState } from "../src/history-render-state";

function question():ChatMessage
{
	return {Id:"q",Role:"user",TurnId:"t",Text:"why?",Reading:{schemaVersion:1,Mode:"local",Entries:[]}};
}

test("compact receipts hold neither tool arguments nor bodies, images or raw error payloads",()=>{
	const U=question(), Before=history_items([U]);
	const Reply=note_receipt({command:"read",params:{path:"omit.md"}},{success:true,contentItems:[{text:JSON.stringify({text:"omit text",truncated:true})}]},null);
	assert.equal(Reply.Outcome,"returned");assert.match(entry_text(Reply,[]),/片段/);
	for(const [Reason,Outcome] of [["用户取消","cancelled"],["图像额度","limit"],["不支持图像","no-vision"],["版本已变化","stale"],["otherwise","failed"]] as const)
	{
		const Entry=read_failure("pdf-image",Error(Reason+" omit raw details"),2);
		assert.equal(Entry.Outcome,Outcome);record_read(U,Entry);
	}
	record_read(U,Reply);
	const Miss=note_receipt({command:"search",params:{query:"omit query"}},{success:true,contentItems:[{text:"[]"}]},null);
	assert.match(entry_text(Miss,[]),/未命中/);record_read(U,Miss);
	assert.doesNotMatch(JSON.stringify(U.Reading),/omit/);
	assert.deepEqual(history_items([U]),Before);
	for(let i=0;i<24;i++) { record_read(U,{Kind:"lookup",Outcome:"returned"}); }
	assert.equal(U.Reading!.Entries.length,24);assert.equal(U.Reading!.Omitted,7);
	const Old=U.Reading;U.CompletionStatus="interrupted";record_read(U,Reply);
	assert.equal(U.Reading,Old);
	assert.match(reading_summary(U.Reading!,true),/已省略/);
});

test("multi-page receipts count distinct returned scans only and still show the latest failure",()=>{
	const U=question();
	for(const Page of [1,2,3,1]) { record_read(U,{Kind:"pdf-image",Outcome:"returned",Page},"a".repeat(64)); }
	assert.equal(reading_summary(U.Reading!,true),"已返回页图 · 3 页");
	record_read(U,{Kind:"pdf-image",Outcome:"stale",Page:4});
	assert.match(reading_summary(U.Reading!,true),/已变化/);
	for(let i=0;i<64;i++) { record_read(U,{Kind:"lookup",Outcome:"returned"}); }
	assert.equal(U.Reading!.Entries.length,64);assert.equal(U.Reading!.Omitted,5);
});

test("old history has no invented log; malformed rows cannot break reading or authorize actions",()=>{
	for(const L of [undefined,{}, {schemaVersion:1,Mode:"local",Entries:[null]}, {schemaVersion:1,Mode:"local",Entries:[],PdfVersion:"bad"}])
	{
		assert.equal(valid_log(L as any),false);
		assert.match(reading_summary(L as any,false),/不可用/);
	}
	assert.match(reading_summary({schemaVersion:1,Mode:"snapshot",Entries:[]},true),/所附材料/);
});

test("a receipt refreshes its own answer only, including an interrupted turn without an answer",()=>{
	const User=question(), Reply:ChatMessage={Id:"a",Role:"assistant",TurnId:"t",Text:"reply"};
	const Unrelated:ChatMessage={Id:"b",Role:"assistant",TurnId:"other",Text:"other"};
	const H=new HistoryRenderState(), All=[User,Reply,Unrelated];
	H.prepare(All,All,null);const A=H.version("a"), B=H.version("b");
	record_read(User,{Kind:"pdf-text",Outcome:"empty",Page:1});H.prepare(All,All,null);
	assert.ok(H.version("a")>A);assert.equal(H.version("b"),B);
	User.CompletionStatus="interrupted";H.prepare(All,All,null);
	assert.equal(H.unanswered_read(User),false);
	H.prepare([User],[User],null);assert.equal(H.unanswered_read(User),true);
});
