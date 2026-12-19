import { heading_label } from "../interactive/math-labels";
import type { PdfRegionInput } from "./types";
import { focus_region, type PdfViewPosition } from "./reading-spot";

interface Band { left:number; right:number; top:number; bottom:number; }
export interface TextFragment { x:number; y:number; text:string; }
export type ObjectKind="formula"|"statement"|"proof"|"paragraph"|"line"|"area";
export interface ReadingObject
{
	kind:ObjectKind;
	column?:"left"|"right";
	label?:string;
	area:PdfRegionInput;
	context:PdfRegionInput;
}
interface Line extends Band { kind:ObjectKind; label?:string; }
export interface PageLayout { width:number; height:number; gutter?:number; columns:Line[][]; }
const midpoint=(A:number,B:number)=>(A+B)/2;
const clamp=(N:number,Lo:number,Hi:number)=>Math.max(Lo,Math.min(Hi,N));
const round=(N:number)=>Math.round(N*1e5)/1e5;

// Work in displayed page axes on a small raster, including on scans. The
// scratch mask is discarded; only line rectangles and short labels survive.
export function page_layout(Image:Pick<ImageData,"width"|"height"|"data">, Text:readonly TextFragment[]=[]):PageLayout
{
	const {width:W,height:H,data}=Image;
	const Ink=new Uint8Array(W*H), Rows=new Uint32Array(H), Projection=new Uint32Array(W);
	const Edge=Math.floor(W*.014);
	// Sample paper luminance: ignore single black borders and isolated specks.
	const Samples:number[]=[];
	for(let I=0;I<W*H;I+=83) { Samples.push(data[I*4+1]); }
	Samples.sort((A,B)=>A-B);
	const Threshold=clamp((Samples[Math.floor(Samples.length*.78)]??255)-54,80,198);
	for(let Y=0;Y<H;Y++)
	{
		for(let X=Edge;X<W-Edge;X++)
		{
			const I=Y*W+X, P=I*4;
			if(data[P+3]>128 && (data[P]+2*data[P+1]+data[P+2])/4<Threshold)
			{
				Ink[I]=1; Rows[Y]++;
			}
		}
		// Headers, footers and horizontal rules may span both columns.
		if(Y<H*.09 || Y>H*.94 || Rows[Y]>W*.68) { continue; }
		for(let X=Edge;X<W-Edge;X++) { Projection[X]+=Ink[Y*W+X]; }
	}
	const Gutter=column_break(Projection,H);
	const spans=(Left:number,Right:number):Line[]=>{
		const Lines:Band[]=[];
		let Previous:Band|undefined;
		for(let Y=0;Y<H;Y++)
		{
			if(Rows[Y]<2 || Rows[Y]>W*.72) { continue; }
			let Min=Right,Max=Left,Count=0;
			for(let X=Left;X<Right;X++)
			{
				if(!Ink[Y*W+X]) { continue; }
				Min=Math.min(Min,X); Max=X; Count++;
			}
			if(Count<2 || Count>(Right-Left)*.86) { continue; }
			if(!Previous || Y-Previous.bottom>Math.max(1,Math.round(H/520)))
			{
				Previous={top:Y,bottom:Y+1,left:Min,right:Max+1};Lines.push(Previous);
			}
			else { Previous.left=Math.min(Previous.left,Min);Previous.right=Math.max(Previous.right,Max+1);Previous.bottom=Y+1; }
		}
		const Useful=Lines.filter(L=>L.bottom-L.top>=Math.max(2,H*.003) && L.right-L.left>=W*.012);
		const heights=Useful.map(L=>L.bottom-L.top).sort((a,b)=>a-b);
		const typical=clamp(heights[Math.floor(heights.length/2)]??12,6,H*.05);
		const LinesWithText=Useful.map(()=>"");
		for(const Item of Text)
		{
			if(Item.x<Left || Item.x>=Right) { continue; }
			const Index=Useful.findIndex(L=>L.top-2<=Item.y && Item.y<L.bottom+2);
			if(Index>=0 && LinesWithText[Index].length<400) { LinesWithText[Index]+=Item.text.slice(0,400); }
		}
		return Useful.map((L,I)=>{
			const Raw=LinesWithText[I].trim(), Label=Raw && heading_label(Raw);
			const Indented=L.left>Left+.17*(Right-Left) && L.right<Right-.08*(Right-Left);
			// A separate cluster at the right margin commonly carries an
			// equation number. It belongs to this line, not to another column.
			let Last=L.left,Tagged=false;
			for(let X=L.left;X<L.right;X++)
			{
				let Y=L.top;
				while(Y<L.bottom && !Ink[Y*W+X]) { Y++; }
				if(Y===L.bottom) { continue; }
				if(X-Last>(Right-Left)*.08 && X>Right-(Right-Left)*.25 && Last>L.left+(Right-Left)*.09) { Tagged=true; }
				Last=X;
			}
			const Math=/[=∫∑∏≤≥∈→±∂∇∞√]|\\(?:frac|tag|sum)\b/.test(Raw);
			const Kind:ObjectKind=Label && !Label.startsWith("式 ") ?
				(Label.includes("证明")?"proof":"statement") : /^证(?:明|毕)/.test(Raw)?"proof":
				Math || Label || Tagged || !Raw && ((Indented && (L.right-L.left)>(Right-Left)*.12) || L.bottom-L.top>typical*1.3) ?
					"formula" : (L.right-L.left)>(Right-Left)*.56 ? "paragraph":"line";
			return {...L,kind:Kind,...(Label?{label:Label}:{})};
		});
	};
	return {width:W,height:H,gutter:Gutter,columns:Gutter?[spans(Edge,Gutter),spans(Gutter,W-Edge),spans(Edge,W-Edge)]:[spans(Edge,W-Edge)]};
}

function column_break(Counts:Uint32Array,H:number):number|undefined
{
	const W=Counts.length;
	let Start=-1,Best=0,Found:number|undefined;
	for(let X=Math.floor(.27*W);X<=.73*W;X++)
	{
		if(Counts[X]<=Math.max(1,H*.006)) { if(Start<0) { Start=X; } continue; }
		if(Start<0) { continue; }
		const Mid=midpoint(Start,X),Gap=X-Start;Start=-1;
		if(Mid<.34*W || Mid>.66*W || Gap<W*.022) { continue; }
		const Weight=Gap/(1+Math.abs(Mid/W-.5)*16);
		if(Weight>Best) { Found=Math.round(Mid);Best=Weight; }
	}
	if(!Found) { return; }
	let Left=0,Right=0,NL=0,NR=0;
	for(let X=0;X<W;X++)
	{
		if(X<Found) { Left+=Counts[X];if(Counts[X]>2) { NL++; } }
		else { Right+=Counts[X];if(Counts[X]>2) { NR++; } }
	}
	// A right-aligned equation number alone isn't a column.
	if(Math.min(Left,Right)<.19*(Left+Right) || Math.min(NL,NR)<W*.14 || Math.min(Left,Right)<W*H*.0012) { return; }
	return Found;
}

export function reading_object(Layout:PageLayout, View:PdfViewPosition):ReadingObject|undefined
{
	const Default=focus_region(View);
	if(!Default) { return; }
	const Fallback:ReadingObject={kind:"area",area:Default,context:Default};
	const {width:W,height:H,gutter:G,columns}=Layout;
	const X=(View.Point?.X??midpoint(View.Left,View.Right))*W, Y=(View.Point?.Y??midpoint(View.Top,View.Bottom))*H;
	if(G && !View.Point && View.Left*W<G-W*.14 && View.Right*W>G+W*.14) { return Fallback; }
	let Column=G && X>=G?1:0;
	if(G)
	{
		const Other=columns[1-Column].find(L=>L.top<=Y && L.bottom>=Y);
		const Line=columns[Column].find(L=>L.top<=Y && L.bottom>=Y);
		if(Other && Line && Math.max(Other.left,Line.left)-Math.min(Other.right,Line.right)<W*.014) { Column=2; }
	}
	const Left=G && Column===1?G:0,Right=G && Column===0?G:W,Lines=columns[Column];
	let Index=-1,Distance=Infinity;
	for(const [I,L] of Lines.entries())
	{
		if(L.bottom<=View.Top*H || L.top>=View.Bottom*H || L.right<=View.Left*W || L.left>=View.Right*W) { continue; }
		const D=Math.max(L.top-Y,Y-L.bottom,0);
		if(D<Distance) { Distance=D;Index=I; }
	}
	const L=Lines[Index];
	if(!L || Distance>H*.045 || L.bottom-L.top>H*.38) { return Fallback; }
	const LH=L.bottom-L.top;
	let A=Index,B=Index;
	// Include the statement after a heading or the continuation of a text
	// paragraph. Do not fuse two distinct displayed equations into one target.
	const Paragraph=L.kind==="statement" || L.kind==="paragraph" || L.kind==="proof";
	if(Paragraph)
	{
		const Joins=(U:Line,V:Line)=>!V.label && V.kind!=="proof" && U.kind!=="formula" && V.kind!=="formula" && V.top-U.bottom<Math.min(LH*1.35,H*.025);
		while(A>0 && Index-A<2 && !Lines[A].label && Joins(Lines[A-1],Lines[A])) { A--; }
		while(B+1<Lines.length && B-Index<3 && Joins(Lines[B],Lines[B+1])) { B++; }
	}
	const rect=(First:number,Last:number):PdfRegionInput=>{
		const Pad=clamp(LH*.62,H*.008,H*.024);
		const Top=Math.max(0,Lines[First].top-Pad,First?midpoint(Lines[First-1].bottom,Lines[First].top):0);
		const Bottom=Math.min(H,Lines[Last].bottom+Pad,Last+1<Lines.length?midpoint(Lines[Last].bottom,Lines[Last+1].top):H);
		const X=round(Left/W),Y=round(Top/H);
		return {X,Y,Width:round(Right/W-X),Height:round(Bottom/H-Y)};
	};
	const Area=rect(A,B);
	if(Area.Width*Area.Height>=.99999) { return Fallback; }
	let First=A,Last=B;
	while(First>0 && A-First<2 && Lines[First-1].top>=L.top-H*.23) { First--; }
	while(Last+1<Lines.length && Last-B<2 && Lines[Last+1].bottom<=L.bottom+H*.23) { Last++; }
	const Surrounding=rect(First,Last),Context=Surrounding.Width*Surrounding.Height<.99999?Surrounding:Area;
	const Header=Lines[A].label?Lines[A]:L;
	return {kind:Header.kind,...(Header.label?{label:Header.label}:{}),
		...(G && Column!==2?{column:Column===1?"right" as const:"left" as const}:{}),area:Area,context:Context};
}
