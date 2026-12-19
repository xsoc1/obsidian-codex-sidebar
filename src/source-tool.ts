/** A source tool is created only for an already committed, active API turn.
 * It never goes into operation state, the host history or the model catalog. */
export interface SourceDelivery
{
	Text:string;
	Image?:string;
	Page?:number;
	Check():void;
	Delivered():void;
}
export interface SourceTool
{
	Tool:{ name:string; description:string; inputSchema:object };
	Instructions:string;
	Read(Args:unknown):Promise<SourceDelivery[]>;
}
export type BindSource=(Session:string,Thread:string,Turn:string,Signal:AbortSignal)=>SourceTool|undefined;
