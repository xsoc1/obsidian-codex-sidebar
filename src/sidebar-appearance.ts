import { accessible_name } from "./ui-helpers";

interface SidebarChrome
{
	Root:HTMLElement;
	Toolbar:HTMLElement;
	Header:HTMLElement;
	Session:HTMLElement;
	Light:HTMLElement;
	New:HTMLButtonElement;
	Reconnect:HTMLButtonElement;
	Dock:HTMLElement;
	Options:HTMLDetailsElement;
}

// Move existing controls, never rebuild the editor, the conversation, or
// the model dropdowns. Changing appearance is device-local, like folding.
export function sidebar_appearance(Parts:SidebarChrome,Vault:string,Refresh:()=>void)
{
	const {Root,Toolbar,Header,Session,Light,New,Reconnect,Dock,Options}=Parts;
	const Bar=Root.ownerDocument.createElement("div");
	Bar.className="codex-titlebar";
	Bar.createEl("strong",{text:"Codex"});
	Root.insertBefore(Bar,Toolbar);
	const Label=Header.createEl("label",{cls:"codex-appearance"});
	Label.createSpan({text:"外观"});
	const Picker=Label.createEl("select");
	accessible_name(Picker,"侧栏外观");
	Picker.createEl("option",{value:"native",text:"原生精简"});
	Picker.createEl("option",{value:"glass",text:"经典磨砂"});
	const Key="codex-sidebar-appearance:v1:"+Vault;
	try { if(localStorage.getItem(Key)==="glass") { Picker.value="glass"; } } catch { /* Session only. */ }
	const Arrange=()=>{
		const Native=Picker.value!=="glass";
		Root.classList.toggle("is-native-compact",Native);
		Bar.hidden=!Native;
		if(Native)
		{
			Bar.append(Light,New,Reconnect);
			Dock.prepend(Options);
		}
		else
		{
			Session.appendChild(Light);
			Header.prepend(New);
			Header.insertBefore(Reconnect,Label);
			Toolbar.appendChild(Options);
		}
	};
	Arrange();
	Picker.addEventListener("change",()=>{
		Arrange();
		Refresh();
		try { localStorage.setItem(Key,Picker.value); }
		catch { Label.createSpan({text:"仅本次生效"}); }
	});
}
