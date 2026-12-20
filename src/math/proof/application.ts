import { check_step } from "../check";
import type { Verdict } from "../conditions";
import { notation } from "../notation";
import { Budget } from "./linear";
import { logical_goal, Logic } from "./logic";
import { Scalars } from "./scalars";

// One budget for the additional work in an answer, not per model-supplied
// field. Checking a theorem's stated premises is distinct from validating
// its source, verifying the whole answer or accepting the model's verdict.
export class ApplicationChecker
{
	private readonly Work=new Budget();
	private readonly Results=new Map<string,Verdict>();
	check(Goal:string,Given:string)
	{
		const Id=JSON.stringify([Goal,Given]);
		let R=this.Results.get(Id);
		if(!R)
		{
			R=check_step(Goal,Given);
			if(R.State==="unknown" || R.State==="conflict"&&R.Kind==="identity")
			{ R=this.imply(Goal,Given)??R; }
			this.Results.set(Id,R);
		}
		return R;
	}
	private imply(Goal:string,Given:string):Verdict|undefined
	{
		if(!Goal || !Given || Goal.length>320 || Given.length>320 || /\p{Script=Han}/u.test(Goal+Given)) { return; }
		const Terms=notation(Given).split(/(?<!\\);/);
		if(Terms.length<2 || Terms.length>8) { return; }
		try
		{
			this.Work.spend(100);
			const Context=logical_goal(Goal)?new Logic():new Scalars(this.Work);
			for(const T of Terms) { Context.assume(T); }
			const Status=Context.consistent();
			if(Status.State==="conflict") { return {State:"conflict",Kind:"condition",Reason:Status.Reason}; }
			if(Status.State!=="verified") { return; }
			const Conclusion=Context.prove(Goal);
			if(Conclusion.State==="verified") { return {State:"consistent",Kind:"condition",Reason:"由列出的 "+Terms.length+" 条前提可推出该条件。"}; }
			if(Conclusion.State==="conflict")
			{
				const Why=Conclusion.Witness?"反例："+Conclusion.Witness+"。":"结论与给定条件不相容。";
				return {State:"gap",Kind:"condition",Reason:"所列前提不足以推出这条条件。"+Why};
			}
		}
		catch { /* Keep the original unsupported verdict. */ }
	}
}
