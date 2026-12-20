// Operator-run only. Uses volatile storage, no Obsidian process or API key.
import "fake-indexeddb/auto";
import {IDBFactory} from "fake-indexeddb";
import assert from "node:assert/strict";
import {BookStore} from "../src/pdf/book-store";
import {Bookshelf} from "../src/pdf/bookshelf";
import type {BookIdentity,Location} from "../src/pdf/textbook";
import {find_concepts} from "../src/pdf/concepts";

const Kind=["球平均","有界逆算子","Banach 不动点","矩阵交换子","列紧性","控制收敛定理","闭图像定理","正交基","范数完备性","导数定义"];
const Cases=["最小二乘","z_79","不存在的三角形","定理 4.112","共鸣定理","逐点收敛","压缩映射原理","最小化加权平方误差"];
const Descriptive=[
	"我想找出让所有观测值与拟合值之间的加权误差平方相加后最小的参数。这和距离最近的点有什么关系？",
	"每个固定的输入上取值都有界，能否给整族连续线性算子的范数一个与输入无关的上界？",
	"把两个向量的距离固定缩小到原来的一半，为什么反复迭代就能找到唯一的不动点？",
	"可测函数列有一个共同的可积上界，逐点取极限以后再积分，与先积分后取极限是否一样？"
];
const A="a".repeat(64);
const book=(I:number):BookIdentity=>({Scope:"fixture",Path:"课"+I+"/教材.pdf",Version:A,Pages:500,Stamp:(I+1)+":80"});
function page(I:number,J:number):Location
{
	const Item:Location={Label:"定理 "+(I%10+1)+"."+(J+1),Page:J+1,Via:"answer",
		Concept:{aliases:[Kind[(I+J)%Kind.length]],terms:["练习 "+I+"-"+J],symbols:[{symbol:"z_"+J,meaning:"序列的第 "+J+" 项"}]}};
	if(J===4 || J===5) { Item.Concept={aliases:[J===4?"最佳逼近":"一致有界原理"],terms:[J===4?"正交投影":"逐点有界"]}; }
	return Item;
}
const stats=(Times:number[])=>{
	const Values=Times.slice().sort((a,b)=>a-b),at=(P:number)=>+Values[Math.max(0,Math.ceil(Values.length*P)-1)].toFixed(2);
	return {median:at(.5),p95:at(.95),max:at(1)};
};
async function run()
{
	const Factory=new IDBFactory(),Writer=new BookStore(Factory),Books=240,Items=160;
	for(let I=0;I<Books;I++)
	{
		const L=await Writer.read(book(I));
		await Writer.merge(L,{Locations:Array.from({length:Items},(_,J)=>page(I,J))});
	}
	Writer.close();
	const Reader=new BookStore(Factory),Origin=await Reader.read(book(0));
	const Store=new Bookshelf(Reader,P=>book(Number(P.slice(1,P.indexOf("/")))).Stamp);
	const Initial=performance.now(),BuildGaps:number[]=[];
	let Last=Initial;
	const Beat=setInterval(()=>{const Now=performance.now();BuildGaps.push(Now-Last);Last=Now;},10);
	try { await Store.load(Origin,()=>{}); } finally { clearInterval(Beat); }
	const Build=performance.now()-Initial;
	assert.equal(Store.total,Books);assert.equal(Store.count,Books*Items);
	const Anchor=Store.center(Origin.Path,5)!;
	assert.equal(Store.search(Anchor,"最小二乘").length,Books-1);
	// Keep the same IndexedDB path order for ties (e.g. 10 precedes 2).
	const All=(await Reader.directory(Origin.Scope)).Books.filter(B=>B.Path!==Origin.Path).flatMap(B=>Store.items(B.Path));
	const Scan:number[]=[],Fast:number[]=[];
	const Long=process.argv.includes("--long"),Queries=Long?Descriptive:Cases;
	const BusyGaps:number[]=[];
	const Times=new Map(Queries.map(Q=>[Q,[] as number[]]));
	for(let N=0;N<4;N++) for(const Q of Queries)
	{
		let T=performance.now();
		let Last=T;
		const Timer=Long?setInterval(()=>{const Now=performance.now();BusyGaps.push(Now-Last);Last=Now;},5):undefined;
		const Rows=Long?(await Store.search_reader(Anchor,Q,()=>true))!:Store.search(Anchor,Q);
		if(Timer) { clearInterval(Timer);BusyGaps.push(performance.now()-Last); }
		Fast.push(performance.now()-T);
		Times.get(Q)!.push(Fast[Fast.length-1]);
		T=performance.now();
		const Ref=find_concepts(All,Q);Scan.push(performance.now()-T);
		assert.equal(Rows.length,Ref.length,Q);
		assert.ok(Rows.every((Hit,I)=>Hit.Item===Ref[I].Item && Hit.Score===Ref[I].Score),Q);
	}
	const Recommendations=Store.search(Anchor,"");
	assert.equal(Recommendations.length,Books-1);
	console.log(JSON.stringify({Books,entries:Store.count,queries:Fast.length,buildMs:Math.round(Build),perQueryMs:Object.fromEntries([...Times].map(([Q,Ms])=>[Q,stats(Ms).median])),
		loadTimerIntervalMs:stats(BuildGaps),scanMs:stats(Scan),postingsMs:stats(Fast),suggestions:Recommendations.length,
		...(Long?{queryTimerGapMs:stats(BusyGaps)}:{})}));
	Reader.close();
}
void run().catch(E=>{ console.error(E);process.exitCode=1; });
