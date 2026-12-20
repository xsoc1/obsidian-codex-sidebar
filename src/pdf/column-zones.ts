import type { Row } from "./track";

interface Split { top:number; bottom:number; gutter:number; }

// A page may switch from paired exercises to a full-width theorem. Require
// a shared strip of paper between two substantial runs on at least three
// rows. Per-row noise tolerance keeps a pencil mark from joining the runs.
export function column_zones(Lines:Row[],Ink:Uint8Array,W:number,H:number):Split[]
{
	const Rows=Lines.map(L=>{
		if(L.left>W*.29 || L.right<W*.71 || L.bottom-L.top>H*.13) { return []; }
		const Intervals:{start:number;end:number}[]=[];
		const Sum=new Uint32Array(W+1);
		for(let X=L.left;X<L.right;X++)
		{
			Sum[X+1]=Sum[X];
			for(let Y=L.top;Y<L.bottom;Y++) { Sum[X+1]+=Ink[Y*W+X]; }
		}
		const Total=Sum[L.right];
		let Start=0;
		for(let X=Math.floor(W*.31);X<Math.ceil(W*.69);X++)
		{
			const Gap=Sum[X+1]-Sum[X]<=1 && Math.min(Sum[X],Total-Sum[X])>.19*Total;
			if(!Start && Gap) { Start=X; }
			if(Start && (!Gap || X===Math.ceil(W*.69)-1))
			{
				if(X-Start>=W*.036) { Intervals.push({start:Start,end:X}); }
				Start=0;
			}
		}
		return Intervals;
	});
	const Found:Split[]=[];
	for(let I=0;I<Rows.length-2;I++)
	{
		let Best:{last:number;x:number;score:number}|undefined;
		for(const Gap of Rows[I])
		{
			let Start=Gap.start,End=Gap.end;
			for(let J=I+1;J<Rows.length && Lines[J].top-Lines[J-1].bottom<H*.045;J++)
			{
				const G=Rows[J].find(R=>Math.min(End,R.end)-Math.max(Start,R.start)>=W*.029);
				if(!G) { break; }
				Start=Math.max(Start,G.start);End=Math.min(End,G.end);
				const X=Math.round((Start+End)/2);
				if(J-I<2 || Lines[J].bottom-Lines[I].top<H*.08 || Math.abs(X/W-.5)>.145) { continue; }
				const Score=(J-I)+(End-Start)/W-Math.abs(X/W-.5);
				if(!Best || Best.score<Score) { Best={last:J,x:X,score:Score}; }
			}
		}
		if(Best)
		{
			const Top=Lines[I].top,Bottom=Lines[Best.last].bottom;
			Found.push({top:I?Math.ceil((Top+Lines[I-1].bottom)/2):Top,
				bottom:Best.last+1<Lines.length?Math.floor((Bottom+Lines[Best.last+1].top)/2):Bottom,gutter:Best.x});
			I=Best.last;
		}
	}
	return Found;
}
