import assert from "node:assert/strict";
import test from "node:test";
import { accept, assertSafe, connect, fixture, key, response } from "./harness.mjs";

const tool = "avatcado_test_webhook";
const writes = [tool];

test("a write is never sent when the host cannot ask for consent", async t => {
  let dispatched = false;
  const host = await connect({ apiKey: key, writes, fetch: async () => {
    dispatched = true;
    return response(fixture("hooks-test"));
  } });
  t.after(() => host.close());
  try {
    assert.equal((await host.call(tool)).isError, true);
  } catch (error) {
    assert.match(error.message, /elicitation|capabilit/i);
  }
  assert.equal(dispatched, false);
});

for (const action of ["cancel", "decline", "unchecked"]) {
  test("no write after " + action + " at the approval prompt", async t => {
    let count = 0;
    const host = await connect({ apiKey: key, writes, fetch: async () => {
      count++;
      return response(fixture("hooks-test"));
    } }, () => action === "unchecked" ? { action: "accept", content: { approve: false } } : { action });
    t.after(() => host.close());
    const reply = await host.call(tool);
    assert.equal(reply.isError, true);
    assert.equal(reply.structuredContent.result.outcome, "declined");
    assert.equal(count, 0);
  });
}

test("only operator-selected receiver is used after a separate prompt", async t => {
  const calls = [];
  const prompts = [];
  const host = await connect({ apiKey: key, writes: ["avatcado_set_webhook"],
    webhookUrl: "https://webhooks.example.test/receive",
    fetch: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return response(fixture("hooks-disabled"));
    } }, params => { prompts.push(params); return accept(params); });
  t.after(() => host.close());
  assert.equal((await host.call("avatcado_set_webhook", { url: "https://other.invalid" })).isError, true);
  assert.equal(calls.length, 0);
  const reply = await host.call("avatcado_set_webhook", { enabled: false });
  assert.equal(prompts.length, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    url: "https://api.avatcado.com/v1/webhooks/config",
    body: { url: "https://webhooks.example.test/receive", enabled: false },
  });
  assert.equal(reply.structuredContent.result.enabled, false);
  assertSafe(reply);
});

test("ambiguous writes return explicit uncertainty and never retry", async t => {
  let count = 0;
  const host = await connect({ apiKey: key, writes, fetch: async () => {
    count++;
    throw new Error("sensitive diagnostic");
  } }, accept);
  t.after(() => host.close());
  const reply = await host.call(tool);
  assert.equal(reply.isError, true);
  assert.equal(reply.structuredContent.result.outcome, "uncertain");
  assertSafe(reply, "sensitive diagnostic");
  assert.equal(count, 1);
});
