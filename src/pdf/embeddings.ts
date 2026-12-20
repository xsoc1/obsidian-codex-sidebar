import Packed from "./math-vectors.json";
import Topics from "../math/topics.json";
import type { Location } from "./textbook";

const Width=96;
const Revision="bge-zh-topics/1";
const Alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
type Vector=Int8Array;
interface Phrase { Text:string; Vector:Vector; }
interface Codes { Phrases:Phrase[]; Grams:Map<string,number[]>; Bilingual:Map<string,Vector>; }
let Table:Codes|undefined;

const clean=(S:string)=>S.normalize("NFKC").toLowerCase().replace(/[-–—·\s]+/gu,"");
const noise=/^[定义理个这中时何为什是若则于里的对有到能将和由值把取一个上之让或所都要求了法不以吗得用能下也并从是来它性与多非最限等式图第题在集数]+$/;
function grams(Text:string)
{
	const Keys=new Set<string>();
	for(const Hit of Text.matchAll(/\p{Script=Han}+|[a-z]{3,}/gu))
	{
		const W=Hit[0];
		if(/^[a-z]/.test(W)) { Keys.add(W);continue; }
		for(let I=0;I<W.length;I++)
		{
			if(!noise.test(W[I])) { Keys.add(W[I]); }
			if(I+1<W.length) { Keys.add(W.slice(I,I+2)); }
			if(I+2<W.length) { Keys.add(W.slice(I,I+3)); }
		}
	}
	return Keys;
}

function codes()
{
	if(Table) { return Table; }
	const Grams=new Map<string,number[]>();
	const Phrases=Packed.map(([Name,Bits],I)=>{
		const Text=clean(Name),Vector=Int8Array.from(Bits,C=>Alphabet.indexOf(C)-31);
		for(const K of grams(Text))
		{
			const Ids=Grams.get(K);
			if(Ids) { Ids.push(I); } else { Grams.set(K,[I]); }
		}
		return {Text,Vector};
	});
	// Pool the two original names of an exact bilingual term. Domain
	// neighbours should be closer than unrelated text in the same language.
	const ByName=new Map(Phrases.map(P=>[P.Text,P.Vector]));
	const Bilingual=new Map<string,Vector>();
	for(const [Name,Terms] of Topics)
	{
		const Chinese=ByName.get(clean(Name));
		if(!Chinese) { continue; }
		for(const T of Terms.split(";"))
		{
			const Key=clean(T);
			if(/^[a-z]{3,}$/.test(Key) && ByName.has(Key)) { Bilingual.set(Key,Chinese); }
		}
	}
	Table={Grams,Phrases,Bilingual};return Table;
}

// Pool a fixed bilingual vocabulary in its learned continuous space. This
// is a small offline encoder, not a BGE transformer running in the renderer.
function blend(Out:Float64Array,Value:string,Weight:number)
{
	const Text=clean(Value);
	if(Text.length<2) { return; }
	const {Grams,Phrases,Bilingual}=codes(),Scores=new Map<number,number>();
	for(const Key of grams(Text))
	{
		const Ids=Grams.get(Key);
		if(!Ids) { continue; }
		const Factor=(Key.length===1 ? .32 : Key.length===2 ? 2.2 : 3.5)/Math.sqrt(Ids.length);
		for(const I of Ids) { Scores.set(I,(Scores.get(I)??0)+Factor); }
	}
	const High:{I:number;Score:number}[]=[];
	for(const [I,N] of Scores)
	{
		const T=Phrases[I].Text;
		const Score=Text===T?20:Text.includes(T)?4+Math.min(T.length,12):
			T.includes(Text)?3+Math.min(Text.length,6):N/Math.sqrt(T.length);
		if(Score>.13) { High.push({I,Score}); }
	}
	High.sort((A,B)=>B.Score-A.Score);
	const Peak=High[0]?.Score;
	if(!Peak || Peak<.33) { return; }
	for(const {I,Score} of High.slice(0,10))
	{
		if(Score<Peak*.1) { break; }
		const V=Phrases[I].Vector,W=Weight*(Score/Peak)*Math.min(1,Peak/3);
		const Translation=Bilingual.get(Phrases[I].Text);
		for(let J=0;J<Width;J++) { Out[J]+=(Translation?(V[J]+Translation[J])/2:V[J])*W; }
	}
}

function encode(Parts:readonly string[])
{
	const Sum=new Float64Array(Width);
	for(const [I,P] of Parts.entries()) { blend(Sum,P,I===0?1.4:1); }
	const Length=Math.hypot(...Sum);
	if(!Length) { return; }
	return Int8Array.from(Sum,V=>Math.round(126*V/Length));
}

export function query_vector(S:string)
{
	if(!/\p{Script=Han}|[a-z]{3,}/iu.test(S)) { return; }
	return encode([S]);
}
export function similarity(A:Vector,B:Vector)
{
	let Product=0;
	for(let I=0;I<Width;I++) { Product+=A[I]*B[I]; }
	return Product/(126*126);
}

const Cache=new WeakMap<object,{Key:string;Vector?:Vector}>();
interface StoredVectors { Revision:string; Keys:string[]; Bytes:Int8Array; }
function parts(L:Location)
{
	const C=L.Concept;
	return [...C?.aliases??[],...C?.terms??[],...(C?.symbols??[]).map(S=>S.meaning),
		...(/^\D+\s\d+(?:\.\d+)*$/.test(L.Label)?[]:[L.Label])];
}

export function concept_vector(L:Location)
{
	const Key=L.Concept??L;
	const Old=Cache.get(Key);
	if(Old) { return Old.Vector; }
	const Words=parts(L);
	const Vector=encode(Words);
	Cache.set(Key,{Key:JSON.stringify(Words),Vector});
	return Vector;
}

// Derived values live alongside the current IDB book; its version, pause,
// clear and transaction all apply. No new store, schema bump or corpus scan.
// Reuse unchanged rows even after an edit or a printed-heading reorder.
export function restore_vectors(Locations:Location[],Stored:unknown)
{
	const Old=Stored as Partial<StoredVectors>|undefined;
	if(Old?.Revision!==Revision || !Array.isArray(Old.Keys) || Old.Keys.length>5000 ||
		!(Old.Bytes instanceof Int8Array) || Old.Bytes.length!==Old.Keys.length*Width) { return false; }
	const Indices=new Map(Old.Keys.map((K,I)=>[K,I]));
	let Complete=Old.Keys.length===Locations.length;
	for(const L of Locations)
	{
		const Key=JSON.stringify(parts(L)),I=Indices.get(Key);
		if(I===undefined) { Complete=false;continue; }
		const Bytes=Old.Bytes.subarray(I*Width,(I+1)*Width);
		Cache.set(L.Concept??L,{Key,Vector:Bytes.some(Boolean)?Bytes:undefined});
	}
	return Complete;
}

export function save_vectors(Locations:readonly Location[]):StoredVectors
{
	const Keys:string[]=[],Bytes=new Int8Array(Locations.length*Width);
	for(const [I,L] of Locations.entries())
	{
		const Key=JSON.stringify(parts(L)),Ref=L.Concept??L;
		Keys.push(Key);
		if(Cache.get(Ref)?.Key!==Key) { Cache.delete(Ref); }
		const V=concept_vector(L);
		if(V) { Bytes.set(V,I*Width); }
	}
	return {Revision,Keys,Bytes};
}
