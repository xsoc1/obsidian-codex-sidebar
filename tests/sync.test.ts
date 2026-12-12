import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { SyncServerStore } from "./fixtures/legacy-sync/server-store";
function state(Messages: any[] = []) { return { Settings: { Model: "original-model", Effort: "low", Instructions: "Original" }, Sessions: [{ Id: "original-session", Title: "Original", ThreadId: null, Messages }], ActiveId: "original-session" }; }
test("migration keeps legacy bytes, pinned pages remain consistent during mutations and deletion survives old snapshots", async () =>
{
	const Dir = mkdtempSync(join(tmpdir(), "codex-sync-migration-")), File = join(Dir, "client-original.json"), Old = state([{ Id: "q", Role: "user", Text: "Original", Prompt: "Original prompt" }]);
	writeFileSync(File, JSON.stringify(Old));
	try
	{
		const Store = new SyncServerStore(Dir, "client-original", File); assert.equal(readFileSync(File, "utf8"), JSON.stringify(Old)); assert.equal(readFileSync(File + ".before-sync-v2", "utf8"), JSON.stringify(Old));
		const Page = Store.page("catalog", null, 0), Before = Store.page("history", Page.revision, 0, "original-session");
		Store.observe_message("original-session", { Id: "new", Role: "assistant", Text: "Original new response" }); const Pinned = Store.page("history", Page.revision, 0, "original-session"); assert.deepEqual(Pinned, Before);
		const Key = JSON.stringify(["session-delete", "original-session", ""]), Delete = Store.delta({ scope: Store.Scope, id: "delete-original", baseRevision: Store.Data.Revision, mutations: [{ Key, Kind: "session-delete", SessionId: "original-session", Expected: 0 }] }); assert.equal(Delete.ok, true);
		Store.observe_message("original-session", { Id: "late", Role: "assistant", Text: "Original late" }); assert.equal(Store.materialize().Sessions.length, 0);
		const Reopened = new SyncServerStore(Dir, "client-original", File); assert.equal(Reopened.materialize().Sessions.length, 0); assert.throws(() => Reopened.legacy_write(Old), /拒绝/); assert.ok(existsSync(File));
	}
	finally { assert.ok(resolve(Dir).startsWith(resolve(tmpdir()) + sep)); rmSync(Dir, { recursive: true }); }
});
