import assert from "node:assert/strict";
import test from "node:test";
import { assertSafe, connect, key } from "./harness.mjs";

test("forward MCP cancellation to the in-flight transport", async t => {
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const host = await connect({ apiKey: key, fetch: async (_url, { signal }) => {
    started.resolve();
    return new Promise((_, reject) => {
      signal.addEventListener("abort", () => { stopped.resolve(); reject(signal.reason); }, { once: true });
    });
  } });
  t.after(() => host.close());
  const cancel = new AbortController();
  const result = host.call("avatcado_validate_vat", { vatNumber: "DE111111111" }, { signal: cancel.signal });
  await started.promise;
  cancel.abort();
  await assert.rejects(() => result);
  await stopped.promise;
});

test("one total deadline covers a stalled response", async t => {
  let calls = 0;
  const host = await connect({ apiKey: key, timeoutMs: 40, fetch: async () => {
    calls++;
    return new Response(new ReadableStream({ start() {} }), { status: 200 });
  } });
  t.after(() => host.close());
  const reply = await host.call("avatcado_validate_vat", { vatNumber: "DE111111111" });
  assert.equal(reply.structuredContent.result.outcome, "unavailable");
  assert.equal(reply.structuredContent.result.code, "timeout");
  assert.equal(calls, 1);
});

test("redirects never change the API origin or leak destinations", async t => {
  let calls = 0;
  const host = await connect({ apiKey: key, fetch: async (url, init) => {
    calls++;
    assert.equal(new URL(url).origin, "https://api.avatcado.com");
    assert.equal(init.redirect, "manual");
    return new Response("", { status: 302, headers: { location: "https://sensitive.invalid/secret" } });
  } });
  t.after(() => host.close());
  const result = await host.call("avatcado_list_vat_rates");
  assert.equal(result.isError, true);
  assertSafe(result, "sensitive.invalid");
  assert.equal(calls, 1);
});
