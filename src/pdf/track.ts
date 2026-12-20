import type { ObjectKind } from "./object-layout";

export type TrackDirection="current"|"previous"|"next";
export interface Row
{
	left:number; right:number; top:number; bottom:number;
	kind:ObjectKind;
	label?:string;
	end?:boolean;
	breakBefore?:boolean;
}
export interface TrackingHint
{
	direction:TrackDirection;
	possible_owner?:string;
	equations:string[];
	lines:number;
	at_top:boolean;
	at_bottom:boolean;
}
export function track_step(Direction?:TrackDirection):number
{
	return Direction==="previous"?-1:Direction==="next"?1:0;
}

// Only inspect the requested page, in its displayed orientation. Adjacent
// calls start at a physical page seam, never at a made-up point on that page.
export function boundary_line(Lines:Row[],H:number,End:boolean):number
{
	for(let J=0;J<Lines.length;J++)
	{
		const I=End?Lines.length-1-J:J,L=Lines[I];
		const Center=(L.top+L.bottom)/2;
		if(Center<H*.06 || Center>H*.95) { continue; }
		if(End?L.bottom<H*.65:L.top>H*.35) { break; }
		return I;
	}
	return -1;
}

export function track_rows(Lines:Row[],Index:number,H:number,Direction:TrackDirection)
{
	const L=Lines[Index];
	const First=boundary_line(Lines,H,false), Last=boundary_line(Lines,H,true);
	const stop=(I:number)=>Lines[I].end || Lines[I+1].breakBefore || Lines[I+1].kind==="statement" ||
		Lines[I+1].top-Lines[I].bottom>H*.048;
	let A=Index,B=Index;
	const Before=Direction==="previous" ? .48 : .31, After=Direction==="next" ? .48 : .26;
	while(A>0 && A!==First && L.bottom-Lines[A-1].top<=Before*H && !stop(A-1)) { A--; }
	while(B+1<Lines.length && B!==Last && Lines[B+1].bottom-L.top<=After*H && !stop(B)) { B++; }
	// An aligned display can be the middle of a deduction. Include all its
	// contiguous steps within the legible region. Stop before another exercise.
	while(A>0 && A!==First && Lines[A-1].kind==="formula" && Lines[A].kind==="formula" &&
		Lines[B].bottom-Lines[A-1].top<=H*.72 && !stop(A-1)) { A--; }
	while(B+1<Lines.length && B!==Last && Lines[B+1].kind==="formula" && Lines[B].kind==="formula" &&
		Lines[B+1].bottom-Lines[A].top<=H*.72 && !stop(B)) { B++; }
	const Block=Lines.slice(A,B+1);
	const Anchor=Lines.slice(A,Index+1).reverse().find(R=>R.kind==="statement" || R.kind==="proof" && R.label);
	const Hint:TrackingHint={
		direction:Direction, possible_owner:Anchor?.label,
		equations:Block.flatMap(R=>R.kind==="formula" && R.label ? [R.label] : []).slice(0,16),
		lines:Block.length, at_top:A===First, at_bottom:B===Last && !Lines[B].end
	};
	return {A,B,Hint};
}
