import assert from "node:assert/strict";
import test from "node:test";
import { Approvals } from "../dist/approval.js";
import { assertSafe } from "./harness.mjs";

const tool = "avatcado_submit_vat";
const args = { vatNumber: "DE111111111" };
const approval = { confirmation: { action: "accept", content: { approve: true } } };
const context = (pending, inputResponses) => ({ mcpReq: { requestState: () => pending, inputResponses } });

test("approval is scoped to one instance, tool, payload and use", () => {
  const approvals = new Approvals();
  const challenge = approvals.confirm(tool, args, "Approve?", context());
  assertSafe(challenge);
  assert.throws(() => new Approvals().verify(challenge.requestState));
  const pending = approvals.verify(challenge.requestState);
  const retry = context(pending, approval);
  assert.equal(approvals.confirm("avatcado_delete_webhook", args, "Approve?", retry), false);
  assert.equal(approvals.confirm(tool, { vatNumber: "DE000000000" }, "Approve?", retry), false);
  assert.equal(approvals.confirm(tool, args, "Approve?", retry), true);
  assert.throws(() => approvals.verify(challenge.requestState));
  assert.equal(approvals.confirm(tool, args, "Approve?", context(null, approval)), false);
});

test("expired approval is unusable", t => {
  const clock = t.mock.method(Date, "now", () => 1_000_000);
  const approvals = new Approvals();
  const challenge = approvals.confirm(tool, args, "Approve?", context());
  clock.mock.mockImplementation(() => 1_090_000);
  assert.throws(() => approvals.verify(challenge.requestState));
});

test("pending approval count is bounded and recovers after expiry", t => {
  const clock = t.mock.method(Date, "now", () => 1_000_000);
  const approvals = new Approvals();
  for (let i = 0; i < 128; i++) assert.ok(approvals.confirm(tool, args, "Approve?", context()));
  assert.equal(approvals.confirm(tool, args, "Approve?", context()), false);
  clock.mock.mockImplementation(() => 1_091_000);
  assert.ok(approvals.confirm(tool, args, "Approve?", context()));
});
