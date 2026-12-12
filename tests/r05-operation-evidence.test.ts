import { test } from "node:test";
import assert from "node:assert/strict";
import { create_send_operation, merge_operations } from "../src/sync/operations";
import { content_digest } from "../src/sync/types";
test("R05 field-wise merge keeps known request and pending result independently of which status wins", async () =>
{
	const O = await create_send_operation("original-scope", "s", "q", { Prompt: "Original proof" }, "original-operation");
	O.Request = { input: "Original request" }; O.RequestDigest = await content_digest(O.Request);
	const Meta: any = { ...structuredClone(O), Input: undefined, Request: undefined, Status: "completed", Evidence: { State: "metadata", InputBlob: await content_digest(O.Input), RequestBlob: await content_digest(O.Request), ResultBlob: await content_digest({ receipt: "Original receipt" }) } };
	for(const [L, R] of [[O, Meta], [Meta, O]])
	{
		const Merged = merge_operations([L], [R])[0]; assert.deepEqual(Merged.Input, O.Input); assert.deepEqual(Merged.Request, O.Request);
		assert.equal(Merged.Evidence?.ResultBlob, Meta.Evidence.ResultBlob); assert.equal(Merged.Status, "completed");
	}
});

test("R05 conflicting known Input remains immutable even when either side has another unloaded field", async () =>
{
	const O = await create_send_operation("original-scope", "s", "q", { Prompt: "Original proof" }, "original-operation");
	const L = { ...O, Evidence: { State: "metadata" as const, ResultBlob: await content_digest({ receipt: "original" }) } }, R = { ...structuredClone(L), Input: { Prompt: "Changed proof" } };
	const Merged = merge_operations([L], [R])[0]; assert.deepEqual(Merged.Input, O.Input); assert.equal(Merged.Conflicts!.length, 1); assert.deepEqual((Merged.Conflicts![0].Remote as any).Input, R.Input); assert.equal(Merged.Evidence?.ResultBlob, L.Evidence.ResultBlob);
});
