import type { ChatMessage } from "./history";
import { followup_index } from "./history-view-state";

interface Row { Index:number; Message:ChatMessage }

// Quoted answers in different chains never compete for "latest". Reapply the
// normal legacy/completion rules just to chains affected by this checkpoint.
export class FollowupGroups
{
	readonly Links: ReturnType<typeof followup_index> = new Map();
	private readonly Children = new Map<string, Set<string>>();

	update(Ids: ReadonlySet<string>, Rows: ReadonlyMap<string, Row>, Users: ReadonlyMap<string, ChatMessage>, Active?:string|null):number
	{
		const Changed = new Set<string>();
		for(const Id of Ids)
		{
			const Previous = this.Links.get(Id);
			if(Previous?.ParentId)
			{
				this.Children.get(Previous.RootId)?.delete(Id);
				Changed.add(Previous.RootId);
			}
			this.Links.delete(Id);
			if(this.Children.has(Id)) { Changed.add(Id); }
			const M = Rows.get(Id)?.Message;
			const Quote = M?.Role === "assistant" && M.TurnId ? Users.get(M.TurnId)?.Quote : null;
			if(!Quote) { continue; }
			const Root = Quote.RootMessageId ?? Quote.MessageId;
			const Group = this.Children.get(Root) ?? new Set<string>();
			Group.add(Id);
			this.Children.set(Root, Group);
			Changed.add(Root);
		}

		let Scanned = Ids.size;
		for(const Root of Changed)
		{
			const Group = this.Children.get(Root)!;
			const RowsInOrder = Array.from(Group, Id => Rows.get(Id)!).sort((A,B) => A.Index-B.Index);
			const Messages: ChatMessage[] = [];
			const First = Rows.get(Root)?.Message;
			// In older threads an intermediate answer can be both a child and
			// the named root of another group. Keep its own parent link.
			if(First?.Role === "assistant" && !(First.TurnId && Users.get(First.TurnId)?.Quote))
			{
				this.Links.delete(Root);
				Messages.push(First);
			}
			for(const { Message } of RowsInOrder)
			{
				Messages.push(Users.get(Message.TurnId!)!, Message);
			}
			if(!Group.size) { this.Children.delete(Root); continue; }
			for(const [Id, Link] of followup_index(Messages, Active)) { this.Links.set(Id, Link); }
			Scanned += Messages.length;
		}
		return Scanned;
	}
}
