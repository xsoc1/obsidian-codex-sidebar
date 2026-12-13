// One native refresh per window. Work queued into a later phase runs on this
// frame; rescheduling the current phase always waits for the next refresh.
type Phase = "input" | "ink" | "scroll";
const clocks = new WeakMap<Window, StreamFrames>();

class StreamFrames {
 private phases = {input:new Set<FrameRequestCallback>(), ink:new Set<FrameRequestCallback>(), scroll:new Set<FrameRequestCallback>()};
 private running=false;
 private frame:number|null = null;
 constructor(private win: Window) {}

 schedule(phase:Phase, run:FrameRequestCallback):()=>void {
  const jobs=this.phases[phase];
  jobs.add(run);
  if(this.frame===null)this.frame=this.win.requestAnimationFrame(this.tick);
  return ()=>{
   if(jobs.delete(run) && !this.running && !this.pending() && this.frame!==null){
    this.win.cancelAnimationFrame(this.frame);this.frame=null;
   }
  };
 }
 private pending(){return this.phases.input.size || this.phases.ink.size || this.phases.scroll.size;}
 private tick=(now:number)=>{
  this.running=true;
  try {
   for(const jobs of [this.phases.input,this.phases.ink,this.phases.scroll]){
    for(const run of [...jobs])if(jobs.delete(run))run(now);
   }
  } finally {
   this.running=false;
   this.frame=this.pending()?this.win.requestAnimationFrame(this.tick):null;
  }
 };
}

export function stream_frame(win:Window, phase:Phase, run:FrameRequestCallback):()=>void {
 let clock=clocks.get(win);
 if(!clock){clock=new StreamFrames(win);clocks.set(win,clock);}
 return clock.schedule(phase,run);
}
