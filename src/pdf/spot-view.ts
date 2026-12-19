import type { ContextCapture } from "../context";
import { pdf_spot_label, pdf_view_position } from "./reading-spot";

// A geometry diagram only. No PDF load or screenshot just to show the panel.
export function display_spot(Root:HTMLElement,Capture:ContextCapture):void
{
	const Target=Root.querySelector<HTMLElement>(".codex-spot");
	if(!Target) { return; }
	const At=Capture.reading_position?.();
	const V=pdf_view_position(At?.PdfView);
	Target.empty();
	if(!V || !At?.ReadingPage) { return; }
	const Map=Target.createDiv({cls:"codex-spot-map",attr:{"aria-hidden":"true"}});
	const Window=Map.createSpan({cls:"codex-spot-window"});
	Window.style.inset=[V.Top,1-V.Right,1-V.Bottom,V.Left].map(N=>N*100+"%").join(" ");
	if(V.Point)
	{
		const Dot=Map.createSpan({cls:"codex-spot-point"});
		Dot.style.left=100*V.Point.X+"%";
		Dot.style.top=100*V.Point.Y+"%";
	}
	const Text=Target.createDiv();
	Text.createDiv({text:"第 "+At.ReadingPage+" 页 · "+pdf_spot_label(V)});
	const Percent=(N:number)=>Math.round(100*N)+"%";
	const Extent=V.Point ? "左 "+Percent(V.Point.X)+" · 上 "+Percent(V.Point.Y) :
		"纵向 "+Percent(V.Top)+" – "+Percent(V.Bottom);
	Text.createDiv({cls:"codex-reading-hint",text:Extent});
}

export function watch_spot(Root:HTMLElement,Capture:ContextCapture,Signal:AbortSignal):void
{
	display_spot(Root,Capture);
	const Scroller=Capture.LastView?.containerEl?.querySelector(".pdf-viewer-container");
	if(Scroller)
	{
		Scroller.addEventListener("scrollend",()=>display_spot(Root,Capture),{signal:Signal});
	}
}
