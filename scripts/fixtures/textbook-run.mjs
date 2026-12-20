import {PdfReader} from "./src/pdf/reader";
import {PdfLookup} from "./src/pdf/lookup";

// Host-facing code bundled only by the offline benchmark. Allow reads of
// exactly two operator-supplied files. Do not bind to the user's workspace.
export async function run(Spec,fs)
{
	const Rows=[];
	for(const {Name,Path} of Spec.files)
	{
		const Stat=fs.statSync(Path);
		const File={path:Name+".pdf",extension:"pdf",stat:{mtime:Stat.mtimeMs,size:Stat.size}};
		const Reader=new PdfReader({vault:{
			getFileByPath:P=>P===File.path?File:null,
			readBinary:async F=>{
				if(F!==File) { throw Error("unexpected fixture"); }
				return Uint8Array.from(fs.readFileSync(Path)).buffer;
			}
		}},null);
		try
		{
			for(const Case of Spec.cases.filter(C=>C.name===Name))
			{
				const {id,page,action,direction,at,include,exclude,expected}=Case;
				const Point={X:at[0],Y:at[1]};
				const Lookup=new PdfLookup({Path:File.path,Page:page,View:{Left:0,Right:1,Top:0,Bottom:1,Rotation:0,Point}},
					(P,Signal)=>Reader.open_lookup(P,Signal));
				try
				{
					const Start=performance.now();
					const Read=await Lookup.run({action,...direction?{direction}:{}},true,()=>true);
					const ms=Math.round((performance.now()-Start)*10)/10;
					const Info=JSON.parse(Read.Result.contentItems[0].text);
					if(Info.pages!==(Name==="hardy"?587:248)) { throw Error("Unexpected edition of "+Name); }
					const R=Read.Refs[0],Box=R?.Region;
					const inside=([x,y])=>Box && x>=Box.X && x<=Box.X+Box.Width && y>=Box.Y && y<=Box.Y+Box.Height;
					const position=include.every(inside) && !exclude.some(inside);
					const receipt=Read.Refs.length===1 && R.Page===expected && R.Path===File.path && R.Version===Read.Version &&
						R.ImageKind==="region" && Read.Entry.Page===expected && Read.Entry.Outcome==="returned" &&
						Read.Result.contentItems[1]?.imageUrl.startsWith("data:image/jpeg;base64,")===true;
					Rows.push({id,action,actualPage:R?.Page,position,receipt,ok:position&&receipt,ms,box:Info.crop});
				}
				finally { Lookup.close(); }
			}
		}
		finally { Reader.close(); }
	}
	return Rows;
}
