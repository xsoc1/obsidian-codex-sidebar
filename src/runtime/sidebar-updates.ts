// Per-leaf invalidations. Structural rendering remains synchronous and consumes
// any queued partial work. No DOM, session, or message is captured in a frame.
export type SidebarPart = "status" | "usage" | "messages";
type Schedule = (Paint: () => void) => () => void;

function next_frame(Paint: () => void): () => void
{
	if(typeof requestAnimationFrame === "function")
	{
		const Id = requestAnimationFrame(Paint);
		return () => cancelAnimationFrame(Id);
	}
	const Timer = setTimeout(Paint,16);
	return () => clearTimeout(Timer);
}

export class SidebarUpdates
{
	private Parts = new Set<SidebarPart>();
	private Cancel?: () => void;
	constructor(private Paint: (Parts: ReadonlySet<SidebarPart>) => void, private Schedule: Schedule = next_frame) {}
	invalidate(...Changes: SidebarPart[]): void
	{
		const Batch = this.Parts;
		for(const Part of Changes) { Batch.add(Part); }
		if(this.Cancel) { return; }
		this.Cancel = this.Schedule(() =>
		{
			if(this.Parts !== Batch) { return; }
			this.Cancel = undefined;
			this.Parts = new Set();
			this.Paint(Batch);
		});
	}
	reset(): void
	{
		if(!this.Cancel) { return; }
		this.Cancel(); this.Cancel = undefined;
		this.Parts = new Set();
	}
}
