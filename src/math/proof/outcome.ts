export type State="verified"|"conflict"|"gap"|"unknown";
export interface Finding { State:State; Reason:string; Witness?:string; }
export const verified=(Reason:string):Finding=>({State:"verified",Reason});
export const conflict=(Reason:string,Witness?:string):Finding=>({State:"conflict",Reason,Witness});
export const gap=(Reason:string,Witness?:string):Finding=>({State:"gap",Reason,Witness});
export function unknown(E:unknown):Finding
{
	return {State:"unknown",Reason:E instanceof Error?E.message:"无法识别这一步。"};
}

export interface System
{
	// Branches inherit the common prefix, never deductions local to siblings.
	assume(Text:string):void;
	consistent():Finding;
	prove(Text:string):Finding;
	branch():System;
	coverage(Guards:string[]):Finding;
}
