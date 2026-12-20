import { empty_book, location_id, merge_book, restore_titles, valid_book, type BookData, type BookDelta, type BookIdentity, type BookSnapshot } from "./textbook";
import { safe_source_path } from "../safe-source-path";
import { restore_vectors, save_vectors } from "./embeddings";
import type { Trail } from "./book-routes";
import { math_label, extended_heading } from "../interactive/math-labels";
import { endpoint, network, notation_table, pair, valid_version, verify_item, type BookEdge, type ConnectionKind, type Directory, type NamedItem } from "./book-network";

interface Meta
{
	Generation:number;
	Paused:boolean;
	Current?:{Version:string;Pages:number;Stamp:string};
}
const Name="codex-sidebar-textbooks-v1";

// The 3.5 reader validates every stored label, and rejects the entire book
// for a Roman heading. Keep those entries and their incident edges in an
// optional extension in the *same* record and transaction.
type Supplement=Pick<BookData,"Locations"|"Links">;
type StoredBook=BookData & {PrintedHeadings?:Supplement;SectionHeadings?:Supplement};
export function stored_book(Data:BookData):StoredBook
{
	// Separate section-only and subordinate headings first. A 3.7 reader
	// understands Roman labels, but would reject the entire record for §113.
	const Basic=partition(Data,"SectionHeadings",extended_heading);
	return partition(Basic,"PrintedHeadings",L=>!math_label(L));
}
function partition(Data:StoredBook,Key:"PrintedHeadings"|"SectionHeadings",Extra:(Label:string)=>boolean):StoredBook
{
	const Locations=Data.Locations.filter(L=>Extra(L.Label));
	if(!Locations.length) { return Data; }
	const Printed=new Set(Locations.map(location_id));
	const Touches=(E:BookData["Links"][number])=>Printed.has(E.From)||Printed.has(E.To);
	return {...Data,Locations:Data.Locations.filter(L=>!Printed.has(location_id(L))),Links:Data.Links.filter(E=>!Touches(E)),
		[Key]:{Locations,Links:Data.Links.filter(Touches)}};
}
function opened_book(Record:StoredBook):BookData
{
	const {PrintedHeadings,SectionHeadings,...Data}=Record;
	return combine(combine(Data,PrintedHeadings),SectionHeadings);
}
function combine(Data:BookData,PrintedHeadings?:Supplement):BookData
{
	if(!PrintedHeadings) { return Data; }
	if(!Array.isArray(PrintedHeadings.Locations) || !Array.isArray(PrintedHeadings.Links) ||
		PrintedHeadings.Locations.length>5000 || PrintedHeadings.Links.length>8000) { throw Error("教材标题记录无效，已保留"); }
	const Locations=Data.Locations.concat(PrintedHeadings.Locations);
	const Ids=new Set(Locations.map(location_id));
	// Removing an old manual label in 3.5 can leave a dangling link.
	return {...Data,Locations,Links:Data.Links.concat(PrintedHeadings.Links.filter(E=>Ids.has(E.From)&&Ids.has(E.To)))};
}

// Device-local and separate from conversations/attachments. Mutations read
// the newest value inside the transaction, never replacing newer approvals.
export class BookStore
{
	private DB?:Promise<IDBDatabase>;
	private readonly Generations=new Map<string,number>();
	current(Lease:Pick<BookSnapshot,"Scope"|"Path"|"Generation">)
	{
		const Key=JSON.stringify([Lease.Scope,Lease.Path]);
		return (this.Generations.get(Key)??Lease.Generation)===Lease.Generation;
	}
	constructor(private Factory?:IDBFactory) {}
	private database()
	{
		if(this.DB) { return this.DB; }
		this.DB=new Promise<IDBDatabase>((resolve,reject)=>{
			const Factory=this.Factory??globalThis.indexedDB;
			if(!Factory) { throw Error("此设备没有可用的教材索引存储"); }
			const R=Factory.open(Name,1);
			R.onupgradeneeded=()=>{
				R.result.createObjectStore("books").createIndex("book","Book");
				R.result.createObjectStore("controls");
			};
			R.onsuccess=()=>{
				R.result.onversionchange=()=>this.close();
				resolve(R.result);
			};
			R.onerror=()=>reject(Error("无法打开教材索引"));
			R.onblocked=()=>reject(Error("教材索引正由另一窗口升级"));
		});
		void this.DB.catch(()=>{this.DB=undefined;});
		return this.DB;
	}
	close():void
	{
		void this.DB?.then(D=>D.close(),()=>{});
		this.DB=undefined;
	}
	private async transact(B:BookIdentity,Edit?:(Data:BookData)=>void,Lease?:BookSnapshot,Control?:"clear"|"pause"|"enable",Action?:"visit"|"manual")
	{
		if(!B.Scope || !/^[a-f0-9]{64}$/.test(B.Version) || !Number.isInteger(B.Pages) || B.Pages<1 || B.Pages>10000) { throw Error("无法核对教材身份"); }
		const Path=safe_source_path(B.Path);
		if(!Path.toLowerCase().endsWith(".pdf")) { throw Error("仅支持 PDF 教材"); }
		const DB=await this.database(), Key=JSON.stringify([B.Scope,Path]), Id=[Key,B.Version];
		return new Promise<BookSnapshot>((resolve,reject)=>{
			const Tx=DB.transaction(["books","controls"],Edit||Control||Action?"readwrite":"readonly");
			const Store=Tx.objectStore("books"),Controls=Tx.objectStore("controls");
			const MetaRequest=Controls.get(Key),DataRequest=Store.get(Id);
			const ShelfKey=JSON.stringify([B.Scope]);
			const Graph=Control==="clear" || Action==="manual"?Controls.get(ShelfKey):undefined;
			let Result:BookSnapshot,Failure="无法读写本机教材索引";
			Tx.oncomplete=()=>{ this.Generations.set(Key,Result.Generation);resolve(Result); };
			Tx.onabort=()=>reject(Error(Failure));
			const Last=Graph??DataRequest;
			Last.onsuccess=()=>{
				try
				{
					const Meta:Meta=MetaRequest.result??{Generation:0,Paused:false};
					if(typeof Meta.Paused!=="boolean" || !Number.isSafeInteger(Meta.Generation)) { throw Error("教材索引设置无效，已保留"); }
					if(Lease && Lease.Generation!==Meta.Generation) { throw Error("索引已清除或切换，请重新打开"); }
					const Data:BookData=Control==="clear" ? empty_book(B) : opened_book(DataRequest.result?.Data??empty_book(B));
					if(!valid_book(B,Data)) { throw Error("教材索引格式无效，未覆盖记录"); }
					if(!Control) { restore_titles(Data); }
					const Cached=!Control && !Meta.Paused && restore_vectors(Data.Locations,DataRequest.result?.Vectors);
					if(Control)
					{
						Meta.Generation++;
						if(Control==="clear")
						{
							delete Meta.Current;
							if(Graph?.result!==undefined)
							{
								const Shelf=network(Graph.result);
								Shelf.Edges=Shelf.Edges.filter(E=>E.Left.Path!==Path && E.Right.Path!==Path);
								Controls.put(Shelf,ShelfKey);
							}
							const Keys=Store.index("book").getAllKeys(Key);
							Keys.onsuccess=()=>{ for(const K of Keys.result) { Store.delete(K); } };
						}
						else { Meta.Paused=Control==="pause"; }
						Controls.put(Meta,Key);
					}
					if(Edit)
					{
						if(Meta.Paused) { throw Error("这本书的自动索引已暂停"); }
						Edit(Data);
						if(!valid_book(B,Data)) { throw Error("条目无效或教材索引已满，原记录保留"); }
						if(Graph?.result!==undefined)
						{
							const Shelf=network(Graph.result),Count=Shelf.Edges.length;
							const Remaining=new Map(Data.Locations.map(L=>[location_id(L),L]));
							const Symbols=notation_table(Data.Locations);
							Shelf.Edges=Shelf.Edges.filter(E=>[E.Left,E.Right].every(End=>{
								if(End.Path!==Path || End.Version!==B.Version) { return true; }
								const Found=Remaining.get(End.Item);
								return Found && (!End.Symbol || Symbols.get(End.Item)?.some(X=>X.symbol===End.Symbol));
							}));
							if(Count!==Shelf.Edges.length) { Controls.put(Shelf,ShelfKey); }
						}
					}
					if(Edit || Action==="visit" && !Meta.Paused && DataRequest.result && !Cached)
					{ Store.put({Book:Key,Data:stored_book(Data),Vectors:save_vectors(Data.Locations)},Id); }
					if(!Meta.Paused && B.Stamp && (Edit || Action==="visit" && DataRequest.result) &&
						(Meta.Current?.Version!==B.Version || Meta.Current.Stamp!==B.Stamp))
					{
						Meta.Current={Version:B.Version,Pages:B.Pages,Stamp:B.Stamp};
						Controls.put(Meta,Key);
					}
					Result={Scope:B.Scope,Path,Version:B.Version,Pages:B.Pages,Stamp:B.Stamp,Data,Generation:Meta.Generation,Paused:Meta.Paused};
				}
				catch(E) { Failure=E instanceof Error?E.message:Failure;Tx.abort(); }
			};
		});
	}
	read(B:BookIdentity) { return this.transact(B); }
	visit(B:BookIdentity) { return this.transact(B,undefined,undefined,undefined,"visit"); }
	update(Lease:BookSnapshot,Edit:(Data:BookData)=>void) { return this.transact(Lease,Edit,Lease,undefined,"manual"); }
	merge(Lease:BookSnapshot,Delta:BookDelta) { return this.transact(Lease,Data=>merge_book(Data,Delta),Lease); }
	control(Lease:BookSnapshot,Action:"clear"|"pause"|"enable") { return this.transact(Lease,undefined,Lease,Action); }

	// Keys only: selecting the cross-book tab never opens a vault file.
	async directory(Scope:string):Promise<Directory>
	{
		const DB=await this.database();
		const Root=JSON.stringify([Scope]),Prefix=Root.slice(0,-1)+",";
		const Range=IDBKeyRange.bound(Prefix,Prefix+"\uffff");
		return new Promise((resolve,reject)=>{
			const Tx=DB.transaction(["books","controls"],"readonly");
			const Controls=Tx.objectStore("controls");
			const Keys=Tx.objectStore("books").index("book").getAllKeys(Range);
			const Names=Controls.getAllKeys(Range),Meta=Controls.getAll(Range),Graph=Controls.get(Root);
			Tx.onabort=()=>reject(Error("无法读取跨书目录"));
			Tx.oncomplete=()=>{
				try
				{
					const Out:Directory={Books:[],Legacy:[],Edges:network(Graph.result).Edges};
					const Info=new Map(Names.result.map((Name,I)=>[Name,Meta.result[I] as Meta]));
					const Listed=new Set<string>(),Current=new Set<string>();
					for(const K of Keys.result)
					{
						if(!Array.isArray(K) || K.length!==2 || typeof K[0]!=="string") { continue; }
						const [Owner,Raw]=JSON.parse(K[0]);
						if(Owner!==Scope || K[0]!==JSON.stringify([Scope,Raw])) { continue; }
						const Path=safe_source_path(Raw);
						const M=Info.get(K[0]);
						if(M?.Paused || !Path.toLowerCase().endsWith(".pdf")) { continue; }
						Listed.add(Path);
						const C=M?.Current;
						if(!C || C.Version!==K[1] || !valid_version(C.Version) || !Number.isSafeInteger(C.Pages) ||
							C.Pages<1 || C.Pages>10000 || typeof C.Stamp!=="string") { continue; }
						Current.add(Path);
						Out.Books.push({Scope,Path,Version:C.Version,Pages:C.Pages,Stamp:C.Stamp});
					}
					Out.Legacy=[...Listed].filter(Path=>!Current.has(Path));
					resolve(Out);
				}
				catch(E) { reject(E); }
			};
		});
	}

	// Re-read all legs in the same read transaction. Another open dialog
	// may have removed a bridge or changed just one intermediate statement.
	async inspect(T:Trail,Check:()=>void)
	{
		const DB=await this.database(),Scope=T.Start.Volume.Scope;
		const Volumes=new Set([T.Start.Volume,...T.Steps.map(S=>S.Item.Volume)]);
		if([...Volumes].some(V=>V.Scope!==Scope)) { throw Error("不能跨连接核对教材"); }
		Check();
		const Tx=DB.transaction(["books","controls"],"readonly");
		const Meta=Tx.objectStore("controls"),Books=Tx.objectStore("books");
		const Requests=[...Volumes].map(V=>{
			const Key=JSON.stringify([Scope,V.Path]);
			return {V,Meta:Meta.get(Key),Book:Books.get([Key,V.Version])};
		});
		const Shelf=Meta.get(JSON.stringify([Scope]));
		await new Promise<void>((resolve,reject)=>{
			Tx.oncomplete=()=>resolve();
			Tx.onabort=()=>reject(Error("无法核对教材关联"));
		});
		Check();
		const Data=new Map<string,BookData>();
		for(const R of Requests)
		{
			const V=R.V,M=R.Meta.result as Meta|undefined;
			if(!V.Stamp || !M || M.Paused || !M.Current || M.Generation!==V.Generation ||
				M.Current.Version!==V.Version || M.Current.Stamp!==V.Stamp || !R.Book.result)
			{ throw Error("路径中的教材已变化或已暂停，请刷新"); }
			const Actual=opened_book(R.Book.result.Data);
			if(!valid_book(V,Actual)) { throw Error("索引格式已变化，请重新核对"); }
			restore_titles(Actual);Data.set(V.Path,Actual);
		}
		const Edges=new Set(network(Shelf.result).Edges.map(E=>JSON.stringify(E)));
		for(const {Bridge:{From,To,Edge,Internal}} of T.Steps)
		{
			const A=Data.get(From.Volume.Path)!,B=Data.get(To.Volume.Path)!;
			verify_item(From,A,Edge.Left.Symbol);
			verify_item(To,B,Edge.Right.Symbol);
			if(Internal?!A.Links.some(L=>L.From===Internal.From && L.To===Internal.To && L.Kind===Internal.Kind && L.Confirmed):
				!Edges.has(JSON.stringify(Edge))) { throw Error("路径中的关联已变化，请刷新"); }
		}
	}

	// Commit the two checked identities and the network decision together.
	// No transaction is kept open while the reader is comparing the pages.
	async relate(Left:NamedItem,Right:NamedItem,Choice:{Kind:ConnectionKind;LeftSymbol?:string;RightSymbol?:string}|{Remove:BookEdge},
		Check:()=>void):Promise<BookEdge[]>
	{
		const {Scope}=Left.Volume;
		if(!Scope || Right.Volume.Scope!==Scope || Left.Volume.Path===Right.Volume.Path)
		{ throw Error("只能关联同一连接下的两份不同教材"); }
		const DB=await this.database(),Key=JSON.stringify([Scope]);
		Check();
		return new Promise((resolve,reject)=>{
			const Tx=DB.transaction(["books","controls"],"readwrite");
			const Controls=Tx.objectStore("controls"),Books=Tx.objectStore("books");
			const Reads=[Left,Right].map(Item=>{
				const {Path,Version}=Item.Volume,Name=JSON.stringify([Scope,Path]);
				return {Item,Meta:Controls.get(Name),Record:Books.get([Name,Version])};
			});
			const Graph=Controls.get(Key);
			let Next:BookEdge[],Failure="保存跨书关联失败，未更改原记录";
			Tx.oncomplete=()=>resolve(Next);
			Tx.onabort=()=>reject(Error(Failure));
			Graph.onsuccess=()=>{
				try
				{
					Check();
					const Remove="Remove" in Choice;
					const Requested:BookEdge={Left:endpoint(Left,!Remove?Choice.LeftSymbol:undefined),
						Right:endpoint(Right,!Remove?Choice.RightSymbol:undefined),Kind:Remove?Choice.Remove.Kind:Choice.Kind};
					for(const {Item,Meta,Record} of Reads)
					{
						const V=Item.Volume,M:Meta=Meta.result;
						if(M?.Paused || M?.Generation!==V.Generation || !V.Stamp || M.Current?.Stamp!==V.Stamp ||
							M.Current.Version!==V.Version || !Record.result)
						{ throw Error("教材已变化、已暂停或已清除，请重新核对"); }
						const Data=opened_book(Record.result.Data);
						if(!valid_book(V,Data)) { throw Error("教材索引有变化，请重新核对"); }
						restore_titles(Data);
						verify_item(Item,Data,Item===Left?Requested.Left.Symbol:Requested.Right.Symbol);
					}
					const Shelf=network(Graph.result);
					const Id=pair(Requested),Index=Shelf.Edges.findIndex(E=>pair(E)===Id);
					if(Remove)
					{
						if(Index<0 || JSON.stringify(Shelf.Edges[Index])!==JSON.stringify(Choice.Remove)) { throw Error("关联已变化，请刷新"); }
						Shelf.Edges.splice(Index,1);
					}
					else
					{
						if(Index>=0) { throw Error("已有这组关联，修改前请先撤销"); }
						if(Shelf.Edges.length>=5000) { throw Error("跨书关联已满"); }
						Shelf.Edges.push(Requested);
					}
					Next=network(Shelf).Edges;
					Controls.put(Shelf,Key);
				}
				catch(E) { Failure=E instanceof Error?E.message:Failure;Tx.abort(); }
			};
		});
	}
}
