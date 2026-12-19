import assert from "node:assert/strict";
import test from "node:test";
import { createAvatcadoServer, createServerFromEnvironment } from "../dist/index.js";
import { assertSafe, connect, key, writes } from "./harness.mjs";

const reads = [
  "avatcado_validate_vat", "avatcado_validate_eori", "avatcado_validate_vat_batch",
  "avatcado_list_vat_rates", "avatcado_get_vat_rate", "avatcado_get_webhook",
  "avatcado_list_deliveries", "avatcado_get_delivery",
];

test("read-only startup publishes eight deterministic, annotated, strict tools", async t => {
  const host = await connect({ apiKey: key });
  t.after(() => host.close());
  const { tools } = await host.client.listTools();
  assert.deepEqual(tools.map(tool => tool.name).sort(), reads.slice().sort());
  assertSafe(tools);
  for (const tool of tools) {
    assert.ok(tool.title && tool.description);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.openWorldHint, true);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.outputSchema);
    for (const field of ["apiKey", "baseUrl", "authorization", "url", "secret", "headers"])
      assert.equal(Object.hasOwn(tool.inputSchema.properties, field), false);
  }
  for (const write of writes) await assert.rejects(() => host.call(write));
});

test("operator allowlist exposes just the requested side effects", async t => {
  const host = await connect({ apiKey: key, writes: ["avatcado_test_webhook"] });
  t.after(() => host.close());
  const { tools } = await host.client.listTools();
  assert.equal(tools.length, 9);
  const write = tools.find(tool => tool.name === "avatcado_test_webhook");
  assert.equal(write.annotations.readOnlyHint, false);
  assert.equal(write.annotations.idempotentHint, false);
  assert.equal(write.annotations.destructiveHint, true);
});

for (const settings of [
  { apiKey: "" }, { apiKey: "bad key" }, { apiKey: "avat_live_a\n" }, { writes: ["*"] },
  { writes: ["avatcado_validate_vat"] }, { writes: ["avatcado_set_webhook"] },
  { writes: ["avatcado_set_webhook"], webhookUrl: "http://example.test/receive" },
  { writes: ["avatcado_set_webhook"], webhookUrl: "https://user:pass@example.test/receive" },
  { writes: ["avatcado_set_webhook"], webhookUrl: "https://127.0.0.1/receive" },
  { writes: ["avatcado_set_webhook"], webhookUrl: "https://example.test/receive#secret" },
  ...["https://a.local./", "https://api.localhost./", "https://@example.test/",
    "https:////example.test/", "https://example.test/\u0000", "https://.invalid/"]
    .map(webhookUrl => ({ writes: ["avatcado_set_webhook"], webhookUrl })),
  { timeoutMs: 0 }, { timeoutMs: NaN }, { timeoutMs: Infinity }, { timeoutMs: 60001 },
  { baseUrl: "https://unexpected.invalid" },
].entries()) {
  const [index, options] = settings;
  test("invalid configuration case " + index + " fails without exposing input", () => {
    assert.throws(() => createAvatcadoServer({ apiKey: key, ...options }), error => {
      assertSafe(error.message, "example.test", "unexpected.invalid", "avat_live_a");
      return true;
    });
  });
}

test("fixed origin and explicit environment keep all credentials server-side", () => {
  assert.throws(() => createServerFromEnvironment({}));
  for (const param of [
    { AVATCADO_BASE_URL: "https://unexpected.invalid" },
    { AVATCADO_MCP_WRITES: "all" }, { AVATCADO_MCP_WRITES: "avatcado_delete_webhook," },
    { AVATCADO_MCP_TIMEOUT_MS: "100ms" }, { AVATCADO_MCP_TIMEOUT_MS: "1.5" },
  ]) assert.throws(() => createServerFromEnvironment({ AVATCADO_API_KEY: key, ...param }));
  assertSafe(createServerFromEnvironment({ AVATCADO_API_KEY: key }));
});

test("unsupported fields and bad input are rejected without echo", async t => {
  let count = 0;
  const host = await connect({ apiKey: key, fetch: async () => { count++; throw new Error("forbidden"); } });
  t.after(() => host.close());
  for (const args of [
    { vatNumber: "DE111111111", apiKey: key },
    { vatNumber: "DE111111111", [key]: true },
    { vatNumber: "DE111111111", cache: "false" },
    { vatNumber: "DE111111111", signal: {} },
    { vatNumber: "https://example.test/secret" },
    { vatNumber: "Bearer SECRET" },
    { vatNumber: "DE111111111", requestId: key },
  ]) {
    const reply = await host.call("avatcado_validate_vat", args);
    assert.equal(reply.isError, true);
    assertSafe(reply, "example.test");
  }
  assert.equal(count, 0);
});
