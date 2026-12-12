import { hydrate_matching, is_index } from "./state-pages";
import { update_head, has_stored_session, read_committed, validate_saved_state, write_state_file, type StateFiles } from "./state-store";
import type { StateHead } from "./state-pages";
import type { SessionState } from "../sessions";
import { normalize_outbox, type SendIntent } from "./outbox";
import { merge_sync_metadata } from "../sync/metadata";
import { preserve_durable_resolved_messages } from "../sync/conflicts";
import { preserve_terminal_messages } from "./terminal-messages";

type Snapshot = SessionState & { SchemaVersion?: 2; Outbox?: SendIntent[] };
export type Checkpoint =
	| {Kind:"focus"; Id:string}
	| {Kind:"controls"; Id:string; Value:StateHead["Controls"]}
	| {Kind:"usage"; Id:string; Value:NonNullable<StateHead["Usage"]>[number]}
	| {Kind:"item"; Id:string; MessageId:string}
	| {Kind:"stream"; Id:string; MessageId:string};

function fragment(State:Snapshot | undefined, Change:Extract<Checkpoint,{Kind:"item"|"stream"}>)
{
	const S = State?.Sessions.find(V=>V.Id===Change.Id);
	if(!S || S.StoredPages) { return; }
	const Position = S.Messages.findIndex(V=>V.Id===Change.MessageId);
	const Message = S.Messages[Position];
	if(!Message || Message.CompletionStatus || !["assistant","reasoning"].includes(Message.Role)) { return; }
	return {SessionId:S.Id, Position, Message};
}

// Capture ordinary barriers immediately. A replaceable write never imports a
// later operation status or advances the active session of another scope.
export function snapshot_writer(Files: StateFiles, Path: string, State: Snapshot,
	Live?: () => Snapshot | undefined, Change?: Checkpoint): () => Promise<void>
{
	const Partial = Change && has_stored_session(Files,Path,Change.Id);
	const Capture = (Source: Snapshot) =>
	{
		const Copy = structuredClone(Source); normalize_outbox(Copy);
		Copy.SchemaVersion = 2; validate_saved_state(Copy); return Copy;
	};
	const Frozen = !Live && !Partial ? Capture(State) : undefined;
	// item/completed is a barrier: unlike a stream tick it cannot read ahead
	// into the next event or carry a future turn/completed status.
	const Item = Partial && Change.Kind==="item" ? structuredClone(fragment(State,Change)) : undefined;
	return async () =>
	{
		const Source = Live ? Live() : State;
		if(!Source) { return; }
		if(Partial)
		{
			return update_head(Files,Path,Head =>
			{
				if(!has_stored_session(Files,Path,Change.Id)) { throw Error("操作目标会话已被移除"); }
				if(Change.Kind === "focus") { Head.ActiveId=Change.Id; return; }
				if(Change.Kind === "controls") { Head.Controls=Change.Value; return; }
				if(Change.Kind === "usage") { Head.Usage=[...(Head.Usage ?? []).filter(U=>U.Id!==Change.Id),Change.Value]; return; }
				const New = Change.Kind==="item" ? Item : fragment(Live?.(),Change);
				if(!New) { return; }
				const Index = Head.Fragments.findIndex(F=>F.SessionId===New.SessionId && F.Message.Id===New.Message.Id);
				if(Index < 0) { Head.Fragments.push(New); }
				else { Head.Fragments[Index] = New; }
			});
		}
		const Data = Frozen ?? Capture(Source);
		const Durable = await read_committed(Files,Path);
		if(Durable)
		{
			if(is_index(Durable))
			{
				const Loaded = new Set(Data.Sessions.filter(S=>!S.StoredPages).map(S=>S.Id));
				await hydrate_matching(Files,Path,Durable.Sessions,S=>Loaded.has(S.Id));
			}
			if(Durable.Sync)
			{
				Data.Sync = merge_sync_metadata(Data.Sync, Durable.Sync);
				preserve_durable_resolved_messages(Data, Durable);
			}
			preserve_terminal_messages(Data,Durable);
		}
		await write_state_file(Files,Path,Data);
	};
}
