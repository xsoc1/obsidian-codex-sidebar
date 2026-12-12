// Offline 2.x fixtures only: exercise local conflict, history and receipt compatibility.
export interface DeltaMutation
{
	Key: string;
	Kind: "root" | "settings" | "session" | "message" | "session-delete" | "message-delete";
	SessionId?: string;
	MessageId?: string;
	Expected: number;
	Blob?: string;
}
export const SyncBudgets = { requestBytes: 4 * 1024 * 1024, pageBytes: 128 * 1024, blobChunkBytes: 64 * 1024, maxBlobBytes: 64 * 1024 * 1024, deltaMutations: 64, historyPage: 64 };
export const SyncCapabilities = { incrementalSync: 1, operationStatus: 1, readPaging: 1, pdfImages: 1, pdfRegions: 1, snapshotPaging: 1, catalogInline: 1, conflictFinalization: 1 };

export function require_conflict_finalization(Capabilities: any): void
{
	if(Capabilities?.conflictFinalization !== 1) { throw new Error("Legacy peer lacks conflictFinalization:1"); }
}
