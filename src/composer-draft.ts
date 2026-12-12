import { validate_pair } from "./paired-reading";
import { source_path } from "./edit/document";
import type { ComposerMaterial } from "./composer-material";
export type { ComposerMaterial } from "./composer-material";

export interface ComposerDraft extends ComposerMaterial { schemaVersion: 1; Scope: string; SessionId: string; Revision: number; Text: string; }
interface StorageLike { getItem(Key: string): string | null; setItem(Key: string, Value: string): void; removeItem?(Key: string): void; }
export class ComposerDraftStore
{
	readonly Key: string;
	constructor(private Storage: StorageLike, readonly Scope: string, readonly SessionId: string)
	{
		if(!Scope || Scope.length > 2048 || !SessionId || SessionId.length > 128) { throw Error("草稿作用域无效"); }
		this.Key = `codex-sidebar-composer:v1:${encodeURIComponent(Scope)}:${encodeURIComponent(SessionId)}`;
	}
	load(): ComposerDraft | null
	{
		const Raw = this.Storage.getItem(this.Key); if(!Raw) { return null; }
		const D = JSON.parse(Raw) as ComposerDraft;
		this.validate(D);
		return D;
	}
	// A second slot keeps an in-flight draft independent of the editable one.
	held(): ComposerDraft[]
	{
		const Raw = this.Storage.getItem(this.Key + ":held");
		if(!Raw) { return []; }
		const Rows = JSON.parse(Raw);
		if(!Array.isArray(Rows)) { throw Error("保留的发送草稿损坏，原数据未改动"); }
		for(const D of Rows) { this.validate(D); }
		return Rows;
	}
	hold(Expected: number): ComposerDraft
	{
		const D = this.load(), Rows = this.held();
		if(!D || D.Revision !== Expected || Rows.some(R => R.Revision === D.Revision)) { throw Error("此草稿未就绪或已在发送，请先核对"); }
		this.write_held([...Rows, D]); return D;
	}
	release(Revision: number): void
	{
		const Rows = this.held(), Rest = Rows.filter(D => D.Revision !== Revision);
		if(Rest.length !== Rows.length) { this.write_held(Rest); }
	}
	private write_held(Rows: ComposerDraft[]): void
	{
		const Key = this.Key + ":held";
		if(!Rows.length && this.Storage.removeItem) { this.Storage.removeItem(Key); return; }
		const Raw = JSON.stringify(Rows);
		this.Storage.setItem(Key, Raw);
		if(this.Storage.getItem(Key) !== Raw) { throw Error("保留发送草稿失败，请先核对"); }
	}
	private validate(D: ComposerDraft): void
	{
		if(!D || D.schemaVersion !== 1 || D.Scope !== this.Scope || D.SessionId !== this.SessionId || !Number.isSafeInteger(D.Revision) || D.Revision < 1 || typeof D.Text !== "string" || !("Context" in D) || !("Quote" in D)) { throw Error("草稿记录损坏或作用域不匹配, 原数据保留"); }
		if(D.Context) { if(typeof D.Context.Path !== "string" || typeof D.Context.Text !== "string" || typeof D.Context.SelectedText !== "string" || typeof D.Context.CapturedAt !== "string") { throw Error("草稿来源快照损坏"); } source_path(D.Context.Path); if(D.Context.Pair) { validate_pair(D.Context); } }
		if(D.Quote && (D.Quote.SessionId !== this.SessionId || typeof D.Quote.MessageId !== "string" || typeof D.Quote.SelectedText !== "string" || typeof D.Quote.SourceText !== "string")) { throw Error("草稿引用不属于原会话或已损坏"); }
		if(D.Quote?.SourcePath) { source_path(D.Quote.SourcePath); }
		if(D.ContextOrigin !== undefined && !["explicit", "automatic"].includes(D.ContextOrigin)) { throw Error("草稿材料选择标记损坏, 原数据保留"); }
	}
	save(Text: string, Material: ComposerMaterial, Expected: number): ComposerDraft | null
	{
		const Current = this.load(), Revision = Current?.Revision ?? 0;
		const KeepContext = !!Text || !!Material.Quote || Material.ContextOrigin === "explicit";
		const Value = { Text, Context: KeepContext ? Material.Context : null, Quote: Material.Quote, ...(KeepContext && Material.Context && Material.ContextOrigin ? { ContextOrigin: Material.ContextOrigin } : {}) };
		if(Current && Current.Text === Text && JSON.stringify({ Text: Current.Text, Context: Current.Context, Quote: Current.Quote, ...(Current.ContextOrigin ? { ContextOrigin: Current.ContextOrigin } : {}) }) === JSON.stringify(Value)) { return Current; }
		if(Revision !== Expected) { throw Error("另一窗口已更新此会话草稿, 未覆盖双方内容; 请复制当前输入后核对"); }
		if(!Current && !Text && !Material.Quote && !(Material.Context && Material.ContextOrigin === "explicit")) { return null; }
		const Next: ComposerDraft = { schemaVersion: 1, Scope: this.Scope, SessionId: this.SessionId, Revision: Revision + 1, ...structuredClone(Value) }, Raw = JSON.stringify(Next);
		this.validate(Next);
		if(new TextEncoder().encode(Raw).byteLength > 512 * 1024) { throw Error("草稿超过本设备保存预算, 请先复制输入并缩小来源; 当前输入未清除"); }
		this.Storage.setItem(this.Key, Raw); if(this.Storage.getItem(this.Key) !== Raw) { throw Error("草稿保存回读不一致, 当前输入保留"); }
		return Next;
	}
}
