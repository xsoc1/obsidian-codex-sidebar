import type { RpcConnection } from "../rpc";
import { pdf_reference, type PdfImageRef } from "../pdf/types";
import { content_digest, type ClientSync, type SendOperation } from "../sync/types";
import { update_operation } from "../sync/operations";
import { submission_step, type PreparationTicket, type RunLifecycle } from "./lifecycle";

interface Handoff
{
	Runtime:RunLifecycle;
	Ticket:PreparationTicket;
	Connection:RpcConnection;
	Operation:SendOperation;
	Params:{threadId:string|null;input:unknown[]};
	Images:readonly PdfImageRef[];
	Current:()=>ClientSync;
	CheckPackage:()=>void;
	Save:()=>Promise<void>;
	Waiting:()=>void;
	Receipt:(Result:any)=>Promise<any>;
}

// One durable barrier, then exactly one transport call. A timeout after handoff
// is never a reason to retry. The original owner still commits a late receipt.
export async function submit_turn(H:Handoff)
{
	const {Runtime,Ticket,Params,Operation,Images}=H;
	Runtime.check(Ticket);
	const Request=Images.length ? {...Params,input:[...Params.input.slice(0,-Images.length),
		...Images.map(Ref=>({type:"image",url:pdf_reference(Ref.Id)}))]} : structuredClone(Params);
	const RequestDigest=await content_digest(Request);
	Runtime.check(Ticket);
	H.CheckPackage();
	const Sync=H.Current(), Current=Sync.Operations.find(O=>O.Id===Operation.Id);
	if(!Current || Current.Digest!==Operation.Digest || Current.Scope!==Ticket.Scope ||
		Current.SessionId!==Ticket.SessionId || Current.Id!==Ticket.OperationId ||
		Current.SessionDeleted || Current.MessageDeleted || Current.Conflicts?.length || Current.Attempted ||
		!["local","received"].includes(Current.Status) || Ticket.Submitted)
	{ throw Error("原发送记录已变化或已提交，未重复发送"); }
	update_operation(Sync,Current.Id,"submission-unknown",{Request,RequestDigest,Attempted:true,ThreadId:Params.threadId??undefined});
	try
	{
		await H.Save();
		Runtime.check(Ticket);
		const Saved=H.Current().Operations.find(O=>O.Id===Operation.Id);
		if(!Saved || Saved.Digest!==Operation.Digest || Saved.RequestDigest!==RequestDigest ||
			Saved.Status!=="submission-unknown" || !Saved.Attempted || Saved.TurnId || Saved.SessionDeleted ||
			Saved.MessageDeleted || Saved.Conflicts?.length)
		{ throw Error("保存期间发送操作已变化，未再次提交"); }
	}
	catch(E)
	{
		// No call was made. Only this exact, still pending preparation may go
		// back to local. Never roll back a receipt or a different attempt.
		const Pending=H.Current().Operations.find(O=>O.Id===Operation.Id);
		if(Pending?.RequestDigest===RequestDigest && Pending.Digest===Operation.Digest && Pending.Status==="submission-unknown" &&
			!Pending.TurnId && !Pending.Conflicts?.length && !Pending.SessionDeleted && !Pending.MessageDeleted)
		{
			Pending.Attempted=false; Pending.Status="local";
		}
		throw E;
	}
	Ticket.Submitted=true;
	Runtime.stage("submission-unknown",Ticket);
	H.Waiting();
	const Work=H.Connection.request("turn/start",Params).then(H.Receipt);
	const Result=await submission_step(Work,Ticket,Runtime);
	if(!Result?.turn?.id) { throw Error("提交已有凭证但尚无可确认的回合ID, 请核对操作状态, 不自动重发"); }
	return Result;
}
