import { address, endpoint, type BookEdge, type NamedItem } from "./book-network";
import type { Link } from "./textbook";
import type { NotationPair } from "../math/comparison";

export interface Bridge
{
	From:NamedItem; To:NamedItem;
	Edge:BookEdge;
	Internal?:Link;
}
export interface Leg { Bridge:Bridge; Forward:boolean; Item:NamedItem; }
export type TrailKind="basis"|"uses"|"notation"|"equivalent"|"comparison";
export interface Trail
{
	Start:NamedItem;
	Steps:Leg[];
	Kind:TrailKind;
	Notation?:NotationPair;
	Ambiguous?:boolean;
}

const left=(L:Leg)=>L.Forward?L.Bridge.Edge.Left:L.Bridge.Edge.Right;
const right=(L:Leg)=>L.Forward?L.Bridge.Edge.Right:L.Bridge.Edge.Left;
export const destination=(T:Trail)=>T.Steps.at(-1)!.Item;
export const notation_path=(T:Trail)=>T.Notation?[T.Notation.Left,...T.Steps.map(L=>right(L).Symbol!)]:[];

// Walk the arrows in one direction. An equivalent formulation may be
// traversed either way; similarity is never promoted to a proof dependency.
function extend(T:Trail,L:Leg):Trail|undefined
{
	const E=L.Bridge.Edge;
	let Kind=T.Kind,Notation:NotationPair|undefined;
	if(E.Kind==="basis")
	{
		if(Kind==="uses" && !L.Forward || Kind==="basis" && L.Forward) { return; }
		if(Kind==="equivalent") { Kind=L.Forward?"uses":"basis"; }
		else if(Kind==="notation") { Kind="comparison"; }
	}
	else if(E.Kind==="notation" && (!T.Steps.length || T.Kind==="notation"))
	{
		const A=left(L).Symbol!,B=right(L).Symbol!;
		if(T.Notation && T.Notation.Right!==A) { return; }
		Notation={Left:T.Notation?.Left??A,Right:B};Kind="notation";
	}
	else if(E.Kind!=="equivalent" || Kind==="notation") { Kind="comparison"; }
	return {Start:T.Start,Steps:[...T.Steps,L],Kind,Notation};
}

// A bounded breadth-first search over explicit decisions only. Keep
// different translations and the two directions of an implication separate.
export function trails(Start:NamedItem,Bridges:readonly Bridge[])
{
	const Adjacency=new Map<NamedItem,Leg[]>();
	const add=(I:NamedItem,Leg:Leg)=>{
		const List=Adjacency.get(I)??[];List.push(Leg);Adjacency.set(I,List);
	};
	for(const B of Bridges)
	{
		if(B.From.Volume.Scope!==Start.Volume.Scope || B.To.Volume.Scope!==Start.Volume.Scope) { continue; }
		if(B.Internal && !B.Internal.Confirmed) { continue; }
		add(B.From,{Bridge:B,Forward:true,Item:B.To});
		add(B.To,{Bridge:B,Forward:false,Item:B.From});
	}
	const Queue:Trail[]=[{Start,Steps:[],Kind:"equivalent"}];
	const Seen=new Set<string>(),Results:Trail[]=[],Aliases=new Map<NamedItem,Map<string,Trail>>();
	let Cut=false,Examined=0;
	search:for(let Head=0;Head<Queue.length;Head++)
	{
		const T=Queue[Head],Here=T.Steps.length?destination(T):Start;
		const Out=Adjacency.get(Here)??[];
		for(const Move of Out)
		{
			if(++Examined>20000) { Cut=true;break search; }
			const Item=Move.Item;
			if(Item===Start || T.Steps.some(L=>L.Item===Item)) { continue; }
			if(T.Steps.length>=6) { Cut=true;continue; }
			const Next=extend(T,Move);
			if(!Next) { continue; }
			const Id=JSON.stringify([address(endpoint(Item)),Next.Kind,Next.Notation]);
			if(Seen.has(Id)) { continue; }
			Seen.add(Id);Queue.push(Next);
			if(Next.Notation)
			{
				const Pairs=Aliases.get(Item)??new Map<string,Trail>();
				const Old=Pairs.get(Next.Notation.Left);
				if(Old && Old.Notation!.Right!==Next.Notation.Right) { Old.Ambiguous=Next.Ambiguous=true; }
				else { Pairs.set(Next.Notation.Left,Next); }
				Aliases.set(Item,Pairs);
			}
			if(Next.Steps.length>=2 && Item.Volume.Path!==Start.Volume.Path)
			{
				Results.push(Next);
				if(Results.length>=80) { Cut=true;break search; }
			}
		}
	}
	// An ambiguous intermediate name is not a licence to rename variables
	// further along the path, even when both paths end at the same letter.
	for(const T of Results)
	{
		const X=T.Notation?.Left;
		if(X && T.Steps.some(L=>Aliases.get(L.Item)?.get(X)?.Ambiguous)) { T.Ambiguous=true; }
	}
	return {Results,Cut};
}
