import { test } from "node:test";
import assert from "node:assert/strict";
import { page_layout, reading_object } from "../src/pdf/object-layout";
import { focus_region } from "../src/pdf/reading-spot";
import { PdfLookup } from "../src/pdf/lookup";
import { entry_text } from "../src/reading-log";

const Whole={Left:0,Top:0,Right:1,Bottom:1,Rotation:0};
const tap=(X:number,Y=.5)=>({...Whole,Point:{X,Y}});
function sample(){
	const width=640,height=800,data=new Uint8ClampedArray(width*height*4).fill(255);
	function line(X:number,Y:number,W:number,H=13){
		for(let x=X;x<X+W;x++)for(let y=Y;y<Y+H;y++){
			if(x%5 && (y%4 || x%3))data.fill(12,4*(x+width*y),4*(x+width*y)+3);
		}
	}
	return {image:{width,height,data},line};
}
function spread(){
	const s=sample();
	s.line(75,40,518);
	for(const y of [235,275,320,357,393,427,461,500]){
		s.line(40,y,227);
		s.line(355,y,245);
	}
	return page_layout(s.image,[{text:"定义 1.7",x:65,y:242},{text:"证明。",x:362,y:242},
		{text:"x=3",x:150,y:398},{text:"y=5",x:390,y:398}]);
}
test("equal-height taps choose disjoint columns and object rows, while nearby includes preceding and following steps",()=>{
	const L=spread(), left=reading_object(L,tap(.2))!,right=reading_object(L,tap(.8))!;
	assert.equal(left.kind,"formula");assert.equal(right.kind,"formula");
	assert.equal(left.column,"left");assert.equal(right.column,"right");
	assert.ok(left.area.X+left.area.Width<=right.area.X);
	assert.ok(left.area.Y*800>369 && (left.area.Y+left.area.Height)*800<427);
	assert.ok(left.context.Y*800<=357 && (left.context.Y+left.context.Height)*800>440);
	assert.equal(right.context.X,right.area.X);
	assert.equal(reading_object(L,tap(.12,.30))?.label,"定义 1.7");
	assert.equal(reading_object(L,tap(.78,.30))?.kind,"proof");
	assert.equal(reading_object(L,{...Whole,Left:.6,Top:.45,Bottom:.55})?.column,"right");
	const ambiguous={...Whole,Top:.36,Bottom:.65};
	assert.deepEqual(reading_object(L,ambiguous)?.area,focus_region(ambiguous));
});

test("sparse scans and a single right-aligned equation number do not invent a second column",()=>{
	const {image,line}=sample();
	assert.equal(reading_object(page_layout(image),tap(.4))?.kind,"area");
	for(const y of [200,300,400,500]){line(180,y,175);line(544,y,30);}
	const L=page_layout(image);
	assert.equal(L.gutter,undefined);
	assert.equal(reading_object(L,tap(.4))?.area.Width,1);
	assert.equal(reading_object(L,Whole),undefined);
});

test("a local two-column exercise run does not split the full-width theorem underneath",()=>{
	const s=sample();
	for(const y of [70,100,130,160,400,435,470,510,550,590,630]) { s.line(55,y,530); }
	for(const y of [205,245,285,325]) { s.line(72,y,205,18);s.line(355,y,205,18); }
	const P=page_layout(s.image,[{text:"定理 3.4",x:110,y:410}]);
	assert.equal(P.gutter,undefined);
	const left=reading_object(P,tap(.18,.31))!,right=reading_object(P,tap(.78,.31))!;
	assert.equal(left.column,"left");assert.equal(right.column,"right");
	assert.ok(left.area.Width<=right.area.X);
	const heading=reading_object(P,tap(.25,.51))!;
	assert.equal(heading.area.Width,1);assert.equal(heading.label,"定理 3.4");
});

test("track joins consecutive displays to a visible statement, excludes the next one and stops at proof end",()=>{
	const s=sample();
	const Rows=["定理 3.4","证明","a=b (3.6)","=c (3.7)","=d (3.8)","证毕","定理 3.5"];
	const Labels=Rows.map((text,I)=>{
		const y=200+I*30;
		s.line(65,y,452);
		return {text,x:80,y:y+6};
	});
	const P=page_layout(s.image,Labels),S=reading_object(P,tap(.35,.37),"current")!;
	assert.equal(S.tracking?.possible_owner,"定理 3.4");
	assert.deepEqual(S.tracking?.equations,["式 3.6","式 3.7","式 3.8"]);
	assert.ok(S.area.Y*800<=200 && (S.area.Y+S.area.Height)*800<380);
	assert.equal(S.tracking?.at_bottom,false);
});

test("a detached proof square in a scan ends the crop before the next example, unlike an equation number",()=>{
	function trace(Marker:number){
		const s=sample();
		for(const y of [112,148,184,216,249]) { s.line(58,y,369,16); }
		for(let y=0;y<14;y++) for(let x=0;x<Marker;x++){
			if(y===0 || y===13 || x===0 || x===Marker-1){
				const At=((185+y)*640+550+x)*4;s.image.data.fill(16,At,At+3);
			}
		}
		return reading_object(page_layout(s.image),tap(.42,.196),"current")!;
	}
	const Proof=trace(14).area,Numbered=trace(38).area;
	assert.ok((Proof.Y+Proof.Height)*800<216);
	assert.ok((Numbered.Y+Numbered.Height)*800>240);
});

test("previous and next refer to the captured page, not the last call; refusals do not grant a region",async()=>{
	const s=sample(),Calls:number[]=[];
	for(const y of [20,75,102,124,155,630,665,691,720,789]) { s.line(59,y,470); }
	const P=page_layout(s.image,[{text:"引理 1.2",x:80,y:161},{text:"定理 3.4",x:80,y:669}]);
	const Lookup=(N:number)=>new PdfLookup({Path:"定理.pdf",Page:N,View:tap(.6,.85)},async()=>({
		Version:"e".repeat(64),Pages:15,check(){},async image(){return "";},async text(){return "";},
		async object(_,V,C,D){C();return reading_object(P,V,D);},
		async focus(page,Rotation,Area){Calls.push(page);return {Url:"synthetic",Region:{...Area,Rotation,PageWidth:640,PageHeight:800,Scale:2}};}
	}));
	const R=Lookup(8);
	const track=(Args:object,Vision=true)=>R.run({action:"track",...Args},Vision,()=>true);
	const A=await track({direction:"previous"}),B=await track({direction:"next"}),C=await track({});
	assert.deepEqual(Calls,[7,9,8]);
	assert.ok(A.Refs[0].Region!.Y>.8);assert.ok(B.Refs[0].Region!.Y+B.Refs[0].Region!.Height<.2);
	assert.match(entry_text(A.Entry,A.Refs),/第 7 页.*前页末段/);
	assert.match(entry_text(B.Entry,B.Refs),/后页开头/);
	assert.equal(C.Entry.Ref,C.Refs[0].Id);
	assert.match((C.Result.contentItems[0] as {text:string}).text,/定理 3.4/);
	await assert.rejects(track({direction:"prev"}),/方向/);
	await assert.rejects(track({direction:"next",page:10}),/参数/);
	await assert.rejects(track({x:.15}),/参数/);
	await assert.rejects(track({},false),/图像/);
	await assert.rejects(Lookup(1).run({action:"track",direction:"previous"},true,()=>true),/超出/);
	await assert.rejects(Lookup(15).run({action:"track",direction:"next"},true,()=>true),/超出/);
	assert.equal(Calls.length,3);R.close();
});

test("focus and nearby use the frozen layout, not client rectangles; a changed version discards late detection",async()=>{
	const Seen:any[]=[],Layout=spread();let stale=false;
	const R=new PdfLookup({Path:"两栏.pdf",Page:8,View:tap(.8)},async()=>({
		Version:"3".repeat(64),Pages:10,check(){if(stale)throw Error("原 PDF 已变化");},
		async image(){return "full";},async text(){return "";},
		async object(page,V){assert.equal(page,8);return reading_object(Layout,V);},
		async focus(page,Rotation,Area){Seen.push(Area);return {Url:"synthetic",Region:{...Area,Rotation,PageWidth:640,PageHeight:800,Scale:1}};}
	}));
	const call=(Args:object)=>R.run(Args,true,()=>true);
	await assert.rejects(call({action:"nearby",x:.1}),/参数/);
	const A=await call({action:"focus"}),B=await call({action:"nearby"});
	assert.match(entry_text(A.Entry,[]),/右栏 · 算式/);assert.match(entry_text(B.Entry,[]),/右栏 · 含上下文/);
	assert.ok(Seen[1].Height>Seen[0].Height);
	assert.deepEqual(B.Refs[0].Region?.Width,A.Refs[0].Region?.Width);
	stale=true;await assert.rejects(call({action:"focus"}),/已变化/);
	assert.equal(Seen.length,2);
});
