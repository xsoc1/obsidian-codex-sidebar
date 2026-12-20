import {check_step} from "../math/check";
import type {ChatMessage} from "../history";

// Deliberately consume the WHOLE short step (not an arbitrary formula
// found inside a proof). Keep counterexamples and surrounding prose out.
export function step_input(Text:string)
{
	if(Text.length>672) { return; }
	const Body=Text.trim().replace(/[。？?]$/,"");
	const Parts=Body.match(/^(?:若|设|取|已知|给定)\s*(.+?)\s*(?:，|,|。|；)\s*(?:则|故|所以|可得|推出|因此|能否推出)\s*(.+)$/u);
	const clean=(S:string)=>S.trim().replace(/^\$\$([^$]+)\$\$$|^\$([^$]+)\$$/,"$1$2").trim();
	const Goal=clean(Parts?.[2]??Body),Given=Parts?clean(Parts[1]):"";
	if(!Goal || (Parts&&!Given) || Math.max(Goal.length,Given.length)>320 || /[$\x60\n]/.test(Goal+Given)) { return; }
	return {Goal,Given};
}

// Check the reader's own assertion before considering the model's verdict.
// A passive mention, an incomplete selection and an editing request do not
// turn an equation into a claim about unrestricted real variables.
export function requested_check(User:ChatMessage)
{
	if(User.Task || User.Role!=="user" || User.Text.length>768) { return; }
	const Explicit=/^(?:请|帮我)?(?:检查|核对|核验|验算)(?:这一步|此式|下式|恒等式)?[：:\s]*/.exec(User.Text);
	const Question=/(?:是否成立|成立吗|对不对|对吗)[？?]?$/.exec(User.Text);
	if(!Explicit && !Question) { return; }
	let Body=User.Text.slice(Explicit?.[0].length??0,Question?.index).trim();
	if(!Body || Body==="这一步" || Body==="这个")
	{
		const Source=User.Quote??User.Context;
		if(!Source || Source.SelectedTruncated || (!User.Quote && User.Context?.Kind!=="选区")) { return; }
		Body=Source.SelectedText;
	}
	const Input=step_input(Body);
	if(!Input) { return; }
	const Result=check_step(Input.Goal,Input.Given);
	if(Result.State==="unknown" || Result.State==="match") { return; }
	if(Result.Kind==="identity" && Result.State==="conflict" && !Input.Given && !Explicit?.[0].includes("恒等式")) { return; }
	return {...Input,Result};
}

export function reader_verdict(Card:HTMLElement,User:ChatMessage,Open:(Goal:string,Fact:string)=>void)
{
	const Check=requested_check(User);
	if(!Check) { return; }
	const {Goal,Given,Result}=Check;
	const Row=Card.createEl("details",{cls:"codex-reader-verdict"});
	Row.dataset.state=Result.State;
	const Status=Result.State==="consistent"?"相符":Result.State==="gap"?"还缺条件":"发现冲突";
	Row.createEl("summary",{text:"本地核验提问中的一步 · "+Status});
	if(Given) { Row.createDiv({text:"给定："+Given}); }
	Row.createDiv({text:"核验："+Goal});
	Row.createDiv({text:Result.Reason});
	const B=Row.createEl("button",{text:"修改取值",attr:{type:"button"}});
	B.addEventListener("click",()=>Open(Goal,Given));
}
