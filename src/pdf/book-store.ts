import { empty_book, location_id, merge_book, restore_titles, valid_book, type BookData, type BookDelta, type BookIdentity, type BookSnapshot } from "./textbook";
import { safe_source_path } from "../safe-source-path";
import { math_label } from "../interactive/math-labels";

interface Meta { Generation:number; Paused:boolean; }
const Name="codex-sidebar-textbooks-v1";

// The 3.5 reader validates every stored label, and rejects the entire book
// for a Roman heading. Keep those entries and their incident edges in an
// optional extension in the *same* record and transaction.
type StoredBook=BookData & {PrintedHeadings?:Pick<BookData,"Locations"|"Links">};
export function stored_book(Data:BookData):StoredBook
{
	const Locations=Data.Locations.filter(L=>!math_label(L.Label));
	if(!Locations.length) { return Data; }
	const Printed=new Set(Locations.map(location_id));
	const Touches=(E:BookData["Links"][number])=>Printed.has(E.From)||Printed.has(E.To);
	return {...Data,Locations:Data.Locations.filter(L=>!Printed.has(location_id(L))),Links:Data.Links.filter(E=>!Touches(E)),
		PrintedHeadings:{Locations,Links:Data.Links.filter(Touches)}};
}
function opened_book(Record:StoredBook):BookData
{
	const {PrintedHeadings,...Data}=Record;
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
	current(Lease:BookSnapshot)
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
	private async transact(B:BookIdentity,Edit?:(Data:BookData)=>void,Lease?:BookSnapshot,Control?:"clear"|"pause"|"enable")
	{
		if(!B.Scope || !/^[a-f0-9]{64}$/.test(B.Version) || !Number.isInteger(B.Pages) || B.Pages<1 || B.Pages>10000) { throw Error("无法核对教材身份"); }
		const Path=safe_source_path(B.Path);
		if(!Path.toLowerCase().endsWith(".pdf")) { throw Error("仅支持 PDF 教材"); }
		const DB=await this.database(), Key=JSON.stringify([B.Scope,Path]), Id=[Key,B.Version];
		return new Promise<BookSnapshot>((resolve,reject)=>{
			const Tx=DB.transaction(["books","controls"],Edit||Control?"readwrite":"readonly");
			const Store=Tx.objectStore("books"),Controls=Tx.objectStore("controls");
			const MetaRequest=Controls.get(Key),DataRequest=Store.get(Id);
			let Result:BookSnapshot,Failure="无法读写本机教材索引";
			Tx.oncomplete=()=>{ this.Generations.set(Key,Result.Generation);resolve(Result); };
			Tx.onabort=()=>reject(Error(Failure));
			DataRequest.onsuccess=()=>{
				try
				{
					const Meta:Meta=MetaRequest.result??{Generation:0,Paused:false};
					if(typeof Meta.Paused!=="boolean" || !Number.isSafeInteger(Meta.Generation)) { throw Error("教材索引设置无效，已保留"); }
					if(Lease && Lease.Generation!==Meta.Generation) { throw Error("索引已清除或切换，请重新打开"); }
					const Data:BookData=Control==="clear" ? empty_book(B) : opened_book(DataRequest.result?.Data??empty_book(B));
					if(!valid_book(B,Data)) { throw Error("教材索引格式无效，未覆盖记录"); }
					if(!Control) { restore_titles(Data); }
					if(Control)
					{
						Meta.Generation++;
						if(Control==="clear")
						{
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
						Store.put({Book:Key,Data:stored_book(Data)},Id);
					}
					Result={Scope:B.Scope,Path,Version:B.Version,Pages:B.Pages,Data,...Meta};
				}
				catch(E) { Failure=E instanceof Error?E.message:Failure;Tx.abort(); }
			};
		});
	}
	read(B:BookIdentity) { return this.transact(B); }
	update(Lease:BookSnapshot,Edit:(Data:BookData)=>void) { return this.transact(Lease,Edit,Lease); }
	merge(Lease:BookSnapshot,Delta:BookDelta) { return this.update(Lease,Data=>merge_book(Data,Delta)); }
	control(Lease:BookSnapshot,Action:"clear"|"pause"|"enable") { return this.transact(Lease,undefined,Lease,Action); }
}
