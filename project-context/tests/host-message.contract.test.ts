import assert from "node:assert/strict";
import test from "node:test";
import { hostRequestSchema, hostResponseSchema } from "@dwi/contracts";

test("VS Code host bridge accepts only method-specific validated envelopes", () => {
  const request = hostRequestSchema.parse({ kind: "request", id: "req-1", method: "sources.reorder", payload: { projectId: "project-1", expectedRevision: 4, orderedSourceIds: ["source-a", "source-b"] } });
  assert.equal(request.method, "sources.reorder");
  assert.equal(hostRequestSchema.safeParse({ kind: "request", id: "req-2", method: "sources.remove", payload: { projectId: "project-1" } }).success, false);
  assert.equal(hostRequestSchema.safeParse({ kind: "request", id: "req-3", method: "filesystem.read", payload: { path: "/private" } }).success, false);
  assert.equal(hostResponseSchema.safeParse({ kind: "response", id: "req-1", ok: false, error: { code: "forbidden", message: "Not allowed." } }).success, true);
  assert.equal(hostResponseSchema.safeParse({ kind: "response", id: "req-1", ok: false, result: {} }).success, false);
});
