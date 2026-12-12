export type OperationStatus = "local" | "received" | "submission-unknown" | "running" | "completed" | "cancelled" | "failed";
export interface DeletedMessage { SessionId: string; MessageId: string; }
export type OperationEvidenceField = "Input" | "Request" | "Result" | "Conflicts";
export interface OperationEvidence
{
	State: "metadata";
	InputBlob?: string;
	RequestBlob?: string;
	ResultBlob?: string;
	ConflictsBlob?: string;
}
export interface SendOperation
{
	Id: string;
	Scope: string;
	SessionId: string;
	MessageId: string;
	Digest: string;
	Input: unknown;
	Status: OperationStatus;
	TurnId?: string;
	ThreadId?: string;
	Result?: any;
	Error?: string;
	SessionDeleted?: boolean;
	MessageDeleted?: boolean;
	Request?: unknown;
	RequestDigest?: string;
	Attempted?: boolean;
	WaitStopped?: boolean;
	HostRequestDigest?: string;
	Conflicts?: SyncConflict[];
	Revision?: number;
	Origin?: string;
	// Pending fields and verified source blobs are independent of the operation status.
	Evidence?: OperationEvidence;
	// Conflicts can include local audit entries in addition to the verified source array.
	EvidenceDigests?: Partial<Record<OperationEvidenceField, string>>;
}
export interface EntityVersion { Revision: number; Digest: string; Origin: string; }
export interface SyncConflict { Key: string; Reason: string; Local: unknown; Remote: unknown; }
export interface ConflictResolution
{
	SchemaVersion: 1 | 2;
	Id: string;
	Scope: string;
	ConflictId: string;
	Conflict: SyncConflict;
	Choice: "local" | "remote";
	Supersedes?: string[];
}
export interface HistoryLoadState { Status: "unloaded" | "loaded" | "deleted"; Revision: number; Digest?: string; }
export interface ClientSync
{
	SchemaVersion: 1;
	Scope: string;
	Revision: number;
	Versions: Record<string, EntityVersion>;
	Operations: SendOperation[];
	Conflicts: SyncConflict[];
	SettingsDigest?: string;
	SettingsRevision?: number;
	Resolutions?: ConflictResolution[];
	History?: Record<string, HistoryLoadState>;
}

export function canonical_json(Value: unknown): string
{
	return JSON.stringify(Value, (_K, V) => V && typeof V === "object" && !Array.isArray(V) ? Object.fromEntries(Object.entries(V).sort(([A], [B]) => A < B ? -1 : A > B ? 1 : 0)) : V);
}
export async function content_digest(Value: unknown): Promise<string>
{
	const Bytes = new TextEncoder().encode(canonical_json(Value));
	return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", Bytes)), B => B.toString(16).padStart(2, "0")).join("");
}
export function entity_key(Kind: string, SessionId = "", MessageId = ""): string { return JSON.stringify([Kind, SessionId, MessageId]); }
export function client_sync(Scope: string): ClientSync { return { SchemaVersion: 1, Scope, Revision: 0, Versions: {}, Operations: [], Conflicts: [] }; }
