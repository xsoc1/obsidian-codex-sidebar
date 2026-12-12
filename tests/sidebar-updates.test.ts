import { test } from "node:test";
import assert from "node:assert/strict";
import { SidebarUpdates } from "../src/runtime/sidebar-updates";

test("usage and live fallback share a frame; changes during paint go to the next frame",() =>
{
	const Jobs: (()=>void)[] = [], Calls: string[][] = [];
	const Queue = new SidebarUpdates(Parts =>
	{
		Calls.push([...Parts]);
		if(Parts.has("messages")) { Queue.invalidate("status"); }
	}, F=>{ Jobs.push(F); return ()=>{}; });
	for(let I=0; I<100; I++) { Queue.invalidate("usage"); }
	Queue.invalidate("status","messages");
	assert.equal(Jobs.length,1);
	Jobs.shift()!(); Jobs.shift()!();
	assert.deepEqual(Calls,[["usage","status","messages"],["status"]]);
	assert.equal(Jobs.length,0);
});

test("structural refresh or leaf close invalidates delayed frames, even if cancellation raced",() =>
{
	const Jobs: (()=>void)[] = [], Calls: string[][] = [];
	let Cancelled = 0;
	const Queue = new SidebarUpdates(Parts=>Calls.push([...Parts]), F=>{ Jobs.push(F); return ()=>{ Cancelled++; }; });
	Queue.invalidate("messages"); Queue.reset(); Queue.reset();
	Queue.invalidate("status"); Queue.reset();
	Queue.invalidate("usage");
	for(const F of Jobs) { F(); }
	assert.equal(Cancelled,2); assert.deepEqual(Calls,[["usage"]]);
});
