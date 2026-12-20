import { heading_label, math_label } from "../interactive/math-labels";
import { column_zones } from "./column-zones";
import { boundary_line, track_rows, type Row, type TrackDirection, type TrackingHint } from "./track";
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
	tracking?:TrackingHint;
}
interface Columns { gutter?:number; columns:Row[][]; }
export interface PageLayout extends Columns { width:number; height:number; zones?:(Columns & {top:number;bottom:number})[]; }
const midpoint=(A:number,B:number)=>(A+B)/2;
const clamp=(N:number,Lo:number,Hi:number)=>Math.max(Lo,Math.min(Hi,N));
const round=(N:number)=>Math.round(N*1e5)/1e5;

// A detached square at the right margin is a useful visual stop even on
// image-only pages. Require four nearly straight sides; a formula tag,
// punctuation or a single curved glyph must not cut the proof short.
function proof_square(Ink:Uint8Array,W:number,L:Band,X:number):boolean
{
	const N=L.right-X;
	if(N<6 || N>W*.04 || N>(L.bottom-L.top)*1.15) { return false; }
	let Top=L.bottom,Bottom=L.top;
	for(let Y=L.top;Y<L.bottom;Y++)
	{
		for(let I=X;I<L.right;I++)
		{
			if(Ink[Y*W+I]) { Top=Math.min(Top,Y); Bottom=Y+1;break; }
		}
	}
	const H=Bottom-Top;
	if(Math.abs(N-H)>Math.max(1,N*.13)) { return false; }
	const Thickness=Math.max(1,Math.round(N*.1));
	const solid=(Start:number,Stride:number,Inward:number,Length:number)=>{
		for(let D=0;D<Thickness;D++)
		{
			let Count=0;
			for(let I=0;I<Length;I++) { Count+=Ink[Start+D*Inward+I*Stride]; }
			if(Count>=Length*.84) { return true; }
		}
		return false;
	};
	return solid(Top*W+X,1,W,N) && solid((Bottom-1)*W+X,1,-W,N) &&
		solid(Top*W+X,W,1,H) && solid(Top*W+L.right-1,W,-1,H);
}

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
	const spans=(Left:number,Right:number,Top=0,Bottom=H):Row[]=>{
		const Lines:Band[]=[];
		let Previous:Band|undefined;
		for(let Y=Top;Y<Bottom;Y++)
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
			const Raw=LinesWithText[I].trim(), Flat=Raw.replace(/\s+/g,"");
			const NumberAtEnd=/[=∫∑∏≤≥→]/.test(Raw) && /[（(](\d+(?:[.．]\d+){0,4}[a-z]?)[）)]$/i.exec(Flat);
			const Label=Raw && (heading_label(Raw) || (NumberAtEnd?math_label("式 "+NumberAtEnd[1]):undefined));
			const Indented=L.left>Left+.17*(Right-Left) && L.right<Right-.08*(Right-Left);
			// A separate cluster at the right margin commonly carries an
			// equation number. It belongs to this line, not to another column.
			let Last=L.left,TagStart=0;
			for(let X=L.left;X<L.right;X++)
			{
				let Y=L.top;
				while(Y<L.bottom && !Ink[Y*W+X]) { Y++; }
				if(Y===L.bottom) { continue; }
				if(X-Last>(Right-Left)*.08 && X>Right-(Right-Left)*.25 && Last>L.left+(Right-Left)*.09) { TagStart=X; }
				Last=X;
			}
			const HasMath=/[=∫∑∏≤≥∈→±∂∇∞√]|\\(?:frac|tag|sum)\b/.test(Raw);
			const End=/(?:证毕|∎|□|q\.?e\.?d\.?)$/i.test(Flat) || !!TagStart && proof_square(Ink,W,L,TagStart);
			const Heading=/^(?:定理|引理|定义|推论|命题|theorem|lemma|corollary|proposition|definition)(?:[IVXLCDM\d.：:（(]|$)/i.test(Flat);
			// Some scans lose their OCR layer halfway down the sheet. A
			// paragraph restart after a blank line is a crop boundary, not
			// evidence that an unlabelled theorem or proof has ended.
			const Prior=Useful[I-1];
			const Restart=!Raw && Prior && L.top-Prior.bottom>Math.max(typical,L.bottom-L.top) &&
				L.left-Prior.left>(Right-Left)*.016 && L.left-Left<(Right-Left)*.17;
			const Break=Restart || /^(?:习题|练习|例题|examples?|exercises?|problems?)(?:[IVXLCDM\d.：:（(]|$)/i.test(Flat);
			const Kind:ObjectKind=Label && !Label.startsWith("式 ") ?
				(Label.includes("证明")?"proof":"statement") : /^(?:证明[.。:：]?|proof[.:：])/i.test(Flat)?"proof":Heading?"statement":
				HasMath || Label || TagStart && !End || !Raw && ((Indented && (L.right-L.left)>(Right-Left)*.12) || L.bottom-L.top>typical*1.3) ?
					"formula" : (L.right-L.left)>(Right-Left)*.56 ? "paragraph":"line";
			return {...L,kind:Kind,...(Label?{label:Label}:{}),...(End?{end:true}:{}),...(Break?{breakBefore:true}:{})};
		});
	};
	const Whole=spans(Edge,W-Edge);
	if(Gutter) { return {width:W,height:H,gutter:Gutter,columns:[spans(Edge,Gutter),spans(Gutter,W-Edge),Whole]}; }
	const Zones=column_zones(Whole,Ink,W,H).map(({top,bottom,gutter})=>({top,bottom,gutter,
		columns:[spans(Edge,gutter,top,bottom),spans(gutter,W-Edge,top,bottom),Whole]}));
	return {width:W,height:H,columns:[Whole],zones:Zones};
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

export function reading_object(Layout:PageLayout, View:PdfViewPosition, Track?:TrackDirection):ReadingObject|undefined
{
	const Default=focus_region(View);
	if(!Default) { return; }
	const Fallback:ReadingObject={kind:"area",area:Default,context:Default};
	const {width:W,height:H}=Layout;
	const X=(View.Point?.X??midpoint(View.Left,View.Right))*W, Y=(View.Point?.Y??midpoint(View.Top,View.Bottom))*H;
	const Seam=Track==="previous" || Track==="next";
	const Zone=Seam?undefined:Layout.zones?.find(Z=>Z.top<=Y && Z.bottom>=Y);
	const {gutter:G,columns}=Zone??Layout;
	if(!Seam && G && !View.Point && View.Left*W<G-W*.14 && View.Right*W>G+W*.14) { return Fallback; }
	let Column=G && (Seam?Track==="previous":X>=G)?1:0;
	if(G && !Seam)
	{
		const Other=columns[1-Column].find(L=>L.top<=Y && L.bottom>=Y);
		const Line=columns[Column].find(L=>L.top<=Y && L.bottom>=Y);
		if(Other && Line && Math.max(Other.left,Line.left)-Math.min(Other.right,Line.right)<W*.014) { Column=2; }
	}
	const Left=G && Column===1?G:0,Right=G && Column===0?G:W,Lines=columns[Column];
	let Index=Seam?boundary_line(Lines,H,Track==="previous"):-1,Distance=Seam?0:Infinity;
	if(!Seam) for(const [I,L] of Lines.entries())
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
		const Joins=(U:Row,V:Row)=>!V.label && V.kind!=="proof" && U.kind!=="formula" && V.kind!=="formula" && V.top-U.bottom<Math.min(LH*1.35,H*.025);
		while(A>0 && Index-A<2 && !Lines[A].label && Joins(Lines[A-1],Lines[A])) { A--; }
		while(B+1<Lines.length && B-Index<3 && Joins(Lines[B],Lines[B+1])) { B++; }
	}
	const rect=(First:number,Last:number):PdfRegionInput=>{
		const Pad=clamp(LH*.62,H*.008,H*.024);
		const Top=Math.max(Zone?.top??0,Lines[First].top-Pad,First?midpoint(Lines[First-1].bottom,Lines[First].top):0);
		const Bottom=Math.min(Zone?.bottom??H,Lines[Last].bottom+Pad,Last+1<Lines.length?midpoint(Lines[Last].bottom,Lines[Last+1].top):H);
		const X=round(Left/W),Y=round(Top/H);
		return {X,Y,Width:round(Right/W-X),Height:round(Bottom/H-Y)};
	};
	const Area=rect(A,B);
	if(Area.Width*Area.Height>=.99999) { return Fallback; }
	if(Track)
	{
		const Block=track_rows(Lines,Index,H,Track);
		const Segment=rect(Block.A,Block.B);
		if(Segment.Width*Segment.Height>=.99999) { return Fallback; }
		return {kind:L.kind,label:L.label,area:Segment,context:Segment,tracking:Block.Hint,
			...(G && Column!==2?{column:Column===1?"right" as const:"left" as const}:{})};
	}
	let First=A,Last=B;
	while(First>0 && A-First<2 && Lines[First-1].top>=L.top-H*.23) { First--; }
	while(Last+1<Lines.length && Last-B<2 && Lines[Last+1].bottom<=L.bottom+H*.23) { Last++; }
	const Surrounding=rect(First,Last),Context=Surrounding.Width*Surrounding.Height<.99999?Surrounding:Area;
	const Header=Lines[A].label?Lines[A]:L;
	return {kind:Header.kind,...(Header.label?{label:Header.label}:{}),
		...(G && Column!==2?{column:Column===1?"right" as const:"left" as const}:{}),area:Area,context:Context};
}
