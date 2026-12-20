import { ConceptIndex, type ConceptHit } from "./concepts";
import { address, endpoint, neighbours_in, notation_table, type BookEdge, type NamedItem, type Volume } from "./book-network";
import type { BookStore } from "./book-store";
import { location_id, type BookIdentity, type BookSnapshot } from "./textbook";
import { trails, type Bridge, type Trail } from "./book-routes";

export interface ShelfEntry
{
	Path:string;
	Entries:NamedItem[];
}

// A short-lived, local search workspace. It owns no PDF bytes, chats or
// annotation authority. The view drops the entire index on scope change.
export class Bookshelf
{
	private readonly Index=new ConceptIndex<NamedItem>();
	private readonly Books=new Map<string,ShelfEntry>();
	private readonly Nodes=new Map<string,NamedItem>();
	private readonly Internal:Bridge[]=[];
	readonly Unchecked:string[]=[];
	Edges:BookEdge[]=[];
	constructor(private readonly Store:BookStore,private readonly Stamp:(Path:string)=>string|undefined) {}

	get total() { return this.Books.size; }
	get count() { return this.Nodes.size; }
	items(Path:string) { return this.Books.get(Path)?.Entries??[]; }
	current(V:BookIdentity | Volume)
	{
		return !!V.Stamp && this.Stamp(V.Path)===V.Stamp && (!("Generation" in V) || this.Store.current(V));
	}

	async load(First:BookSnapshot,Check:()=>void,Progress?:(Count:number,Total:number)=>void)
	{
		Check();
		const {Scope}=First;
		const Directory=await this.Store.directory(Scope);
		Check();
		this.Edges=Directory.Edges;
		this.Unchecked.push(...Directory.Legacy.filter(P=>P!==First.Path && this.Stamp(P)!==undefined));
		const Others=Directory.Books.filter(B=>B.Path!==First.Path);
		const Start=new Set(this.Edges.flatMap(E=>[E.Left.Path,E.Right.Path]));
		Others.sort((A,B)=>Number(Start.has(B.Path))-Number(Start.has(A.Path)));
		let Last=performance.now(),Tick=Last,Done=0;
		const Total=Others.length+1;
		for(const Id of [First,...Others])
		{
			Check();
			Done++;
			if(!this.current(Id))
			{
				if(Id!==First && this.Stamp(Id.Path)!==undefined) { this.Unchecked.push(Id.Path); }
				continue;
			}
			const B=Id===First?First:await this.Store.read(Id);
			Check();
			if(!this.current(B) || B.Paused || !B.Data.Locations.length) { continue; }
			const Volume:Volume={Scope,Path:B.Path,Version:B.Version,Pages:B.Pages,Stamp:B.Stamp,Generation:B.Generation};
			const Entries:NamedItem[]=[],Symbols=notation_table(B.Data.Locations);
			for(const L of B.Data.Locations)
			{
				const Item={...L,Volume,Notations:Symbols.get(location_id(L))};
				this.Index.add(Item);Entries.push(Item);
				this.Nodes.set(address(endpoint(Item)),Item);
				if(Entries.length%64===0 && performance.now()-Tick>7)
				{
					await new Promise<void>(Done=>setTimeout(Done,0));
					Check();Tick=performance.now();
				}
			}
			this.Books.set(Id.Path,{Path:Id.Path,Entries});
			for(const L of B.Data.Links)
			{
				if(!L.Confirmed) { continue; }
				const end=(Item:string)=>({Path:B.Path,Version:B.Version,Item});
				const Left=end(L.From),Right=end(L.To);
				const From=this.Nodes.get(address(Left)),To=this.Nodes.get(address(Right));
				if(From && To)
				{ this.Internal.push({From,To,Internal:L,Edge:{Left,Right,Kind:L.Kind?"basis":"concept"}}); }
			}
			if(performance.now()-Last>120) { Progress?.(Done,Total);Last=performance.now(); }
		}
		Progress?.(Total,Total);
	}

	peers(Item:NamedItem)
	{
		if(!this.current(Item.Volume)) { return []; }
		return neighbours_in(this.Edges,Item).flatMap(Row=>{
			const Other=this.Nodes.get(address(Row.Other));
			if(!Other || !this.current(Other.Volume)) { return []; }
			return [{...Row,Item:Other}];
		});
	}

	routes(Start:NamedItem)
	{
		const Checked=new Map<Volume,boolean>();
		const Live=(I:NamedItem)=>{
			if(!Checked.has(I.Volume)) { Checked.set(I.Volume,this.current(I.Volume)); }
			return Checked.get(I.Volume);
		};
		const Bridges=this.Internal.filter(B=>Live(B.From)&&Live(B.To));
		for(const Edge of this.Edges)
		{
			const From=this.Nodes.get(address(Edge.Left)),To=this.Nodes.get(address(Edge.Right));
			if(!From || !To || !Live(From) || !Live(To)) { continue; }
			if(Edge.Kind==="notation" && (!From.Notations?.some(S=>S.symbol===Edge.Left.Symbol) ||
				!To.Notations?.some(S=>S.symbol===Edge.Right.Symbol))) { continue; }
			Bridges.push({From,To,Edge});
		}
		return trails(Start,Bridges);
	}

	async inspect(T:Trail,Check:()=>void)
	{
		const Current=()=>{
			Check();
			if(!this.current(T.Start.Volume) || T.Steps.some(S=>!this.current(S.Item.Volume)))
			{ throw Error("路径中的教材已变化，请刷新索引"); }
		};
		Current();
		await this.Store.inspect(T,Current);
		Current();
	}

	search(Item:NamedItem,Text:string):ConceptHit<NamedItem>[]
	{
		if(!this.current(Item.Volume)) { return []; }
		const Hits=Text.trim()?this.Index.search(Text,true):this.Index.related(Item);
		return this.visible(Item,Hits);
	}

	async search_reader(Item:NamedItem,Text:string,Current:()=>boolean)
	{
		const Hits=await this.Index.search_reader(Text,Current);
		if(!Current() || !Hits) { return; }
		return this.current(Item.Volume)?this.visible(Item,Hits):[];
	}

	private visible(Item:NamedItem,Hits:ConceptHit<NamedItem>[])
	{
		const Seen=new Set(this.peers(Item).map(R=>R.Item));
		const Valid=new Map<string,boolean>();
		return Hits.filter(H=>{
			const Other=H.Item,Path=Other.Volume.Path;
			if(Item.Volume.Path===Path || Seen.has(Other)) { return false; }
			if(!Valid.has(Path)) { Valid.set(Path,this.current(Other.Volume)); }
			return Valid.get(Path);
		});
	}

	// Traverse one explicit decision at a time. Re-centering on a work never
	// switches the reader's active document or modifies a note binding.
	center(Path:string,Page:number,Key?:string):NamedItem|undefined
	{
		const Items=this.items(Path);
		return (Key && Items.find(I=>location_id(I)===Key)) ||
			Items.find(I=>I.Page<=Page && (I.Through??I.Page)>=Page) || Items[0];
	}
}
