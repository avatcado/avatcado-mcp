import assert from "node:assert/strict";
import test from "node:test";
import { accept, assertSafe, connect, fixture, key, response, writes } from "./harness.mjs";

const live = "avat_live_synthetic";
const vat = "avatcado_validate_vat";
const eori = "avatcado_validate_eori";
const batch = "avatcado_validate_vat_batch";
const number = { vatNumber: "DE111111111" };
const numbers = { vatNumbers: fixture("batch-mixed").request.body.vat_numbers };
const first = fixture("delivery").response.body.data.id;
const second = "00000000-0000-4000-8000-000000000002";

async function run(t, name, args, sample, apiKey = key) {
  let count = 0;
  const host = await connect({ apiKey, writes, webhookUrl: "https://webhooks.example.test/receive",
    fetch: async () => { count++; return response(sample); } }, accept);
  t.after(() => host.close());
  const reply = await host.call(name, args);
  assert.equal(count, 1);
  assertSafe(reply, live, "sensitive-private");
  return reply.structuredContent.result;
}

for (const [label, name, args, id, modify] of [
  ["wrong VAT", vat, number, "invalid", () => {}],
  ["wrong country", vat, number, "valid", data => { data.country_code = "FR"; }],
  ["wrong EORI", eori, { eoriNumber: "NL000000000" }, "eori-eu", () => {}],
  ["short batch", batch, { vatNumbers: [...numbers.vatNumbers, number.vatNumber] }, "batch-mixed", () => {}],
  ["reordered batch", batch, numbers, "batch-mixed", data => { data.results.reverse(); }],
  ["error identifier", batch, numbers, "batch-mixed", data => { data.results[2].error.vat_number = "DE123"; }],
  ["error metadata", batch, numbers, "batch-mixed", data => { data.results[2].meta.vat_number = "DE123"; }],
  ["wrong rate", "avatcado_get_vat_rate", { countryCode: "DE" }, "rate", () => {}],
  ["wrong delivery", "avatcado_get_delivery", { deliveryId: second }, "delivery", () => {}],
  ["empty next page", "avatcado_list_deliveries", {}, "deliveries-cursor", data => { data.has_more = true; }],
  ["stuck cursor", "avatcado_list_deliveries", { cursor: first }, "deliveries", data => { data.has_more = true; }],
  ["duplicate deliveries", "avatcado_list_deliveries", {}, "deliveries", data => { data.deliveries.push(data.deliveries[0]); }],
  ["wrong filter", "avatcado_list_deliveries", { status: "failed" }, "deliveries", () => {}],
  ["wrong single submission", "avatcado_submit_vat", number, "async-failed", () => {}],
  ["wrong submission count", "avatcado_submit_vat_batch", numbers, "async-batch", () => {}],
  ["unknown rejection", "avatcado_submit_vat_batch", { vatNumbers: ["DE111111111"] }, "async-rejected", () => {}],
  ["wrong receiver", "avatcado_set_webhook", {}, "hooks-default", data => { data.url = "https://sensitive-private.test"; }],
  ["wrong receiver setting", "avatcado_set_webhook", { enabled: false }, "hooks-default", () => {}],
]) {
  test("mismatched reply fails safely once for " + label, async t => {
    const sample = structuredClone(fixture(id));
    modify(sample.response.body.data);
    const result = await run(t, name, args, sample);
    assert.equal(result.outcome, writes.includes(name) ? "uncertain" : "unavailable");
    assert.equal(result.code, "parse_error");
  });
}

for (const [label, apiKey, meta, simulated] of [
  ["test key without mode", key, { mode: undefined }, true],
  ["test key with primary source", key, { source: "vies" }, true],
  ["live key with simulated reply", live, {}, true],
  ["live key with test source only", live, { mode: null }, true],
  ["wrong primary source", live, { mode: null, source: "hmrc" }, false],
  ["unknown registry", live, { mode: null, source: "sensitive-private" }, false],
  ["missing cache flag", key, { cached: undefined }, true],
  ["mixed freshness", key, { cached: true }, true],
  ["cache date on a live answer", key, { cached_at: "2026-01-15T12:00:00Z" }, true],
  ["cached answer without date", live, { mode: null, source: "vies", cached: true, source_status: "cached" }, false],
  ["bad cache date", live, { mode: null, source: "vies", cached: true, source_status: "cached", cached_at: "bad" }, false],
]) {
  test("a negative stays under review for " + label, async t => {
    const sample = structuredClone(fixture("invalid"));
    Object.assign(sample.response.body.meta, meta);
    const result = await run(t, vat, { vatNumber: "DE000000000" }, sample, apiKey);
    assert.equal(result.outcome, "review");
    assert.equal(result.simulated, simulated);
  });
}

test("test evidence in a batch can never be presented as live", async t => {
  const sample = structuredClone(fixture("batch-mixed"));
  delete sample.response.body.meta.mode;
  const result = await run(t, batch, numbers, sample, live);
  assert.equal(result.simulated, true);
  assert.deepEqual(result.results.map(item => item.outcome), ["review", "review", "unavailable", "review"]);
});

for (const [kind, original, normalized, source] of [
  [vat, "che-123.456.789 MWST", "CH123456789", "bfs"],
  [vat, "LI123456789", "CH123456789", "bfs"],
  [vat, "ABN 51824753556", "AU51824753556", "abr"],
  [vat, "NO123456789 MVA", "NO123456789", "brreg"],
  [vat, "GB123456789", "GB123456789", "hmrc"],
  [vat, "DE 111.111.111", "DE111111111", "vies"],
  [eori, "EL123456789", "GR123456789", "ec_eos"],
  [eori, "gb 111111111111", "GB111111111111", "hmrc"],
]) {
  test("correlate canonical " + kind + " for " + original, async t => {
    const sample = structuredClone(fixture(kind === vat ? "valid" : "eori-eu"));
    const { data, meta } = sample.response.body;
    data[kind === vat ? "vat_number" : "eori_number"] = normalized;
    data.country_code = normalized.slice(0, 2);
    Object.assign(meta, { mode: null, source });
    const args = { [kind === vat ? "vatNumber" : "eoriNumber"]: original };
    const result = await run(t, kind, args, sample, live);
    assert.equal(result.outcome, "registered");
    assert.equal(result.simulated, false);
  });
}

test("cached primary evidence is only decisive when allowed and dated", async t => {
  const sample = structuredClone(fixture("valid"));
  Object.assign(sample.response.body.meta, { mode: null, source: "vies", cached: true,
    cached_at: "2026-01-15T12:00:00Z", source_status: "cached" });
  assert.equal((await run(t, vat, number, sample, live)).outcome, "registered");
  assert.equal((await run(t, vat, { ...number, cache: false }, sample, live)).outcome, "review");
});

test("requester disables cache unless the caller opts in", async t => {
  const sample = structuredClone(fixture("requester"));
  Object.assign(sample.response.body.meta, { mode: null, source: "vies", cached: true,
    cached_at: "2026-01-15T12:00:00Z", source_status: "cached" });
  const request = { ...number, requesterVatNumber: "NL111111111B01" };
  assert.equal((await run(t, vat, request, sample, live)).outcome, "review");
  assert.equal((await run(t, vat, { ...request, cache: true }, sample, live)).outcome, "registered");
});

test("inconsistent rate summaries do not return untrustworthy data", async t => {
  for (const duplicate of [false, true]) {
    const sample = structuredClone(fixture("rates"));
    if (duplicate) sample.response.body.data[1] = sample.response.body.data[0];
    else sample.response.body.meta.count++;
    const reply = await run(t, "avatcado_list_vat_rates", {}, sample);
    assert.equal(reply.outcome, "unavailable");
  }
});

for (const status of [408, 429, 502]) {
  test("an opaque HTTP " + status + " on a write requires reconciliation", async t => {
    const sample = structuredClone(fixture("hooks-no-test"));
    sample.response.status = status;
    sample.response.body.error.code = "unknown_error";
    const result = await run(t, "avatcado_test_webhook", {}, sample);
    assert.equal(result.outcome, "uncertain");
  });
}

test("contradictory status and delivery result requires reconciliation", async t => {
  const sample = structuredClone(fixture("hooks-test"));
  sample.response.body.data.status_code = 502;
  const result = await run(t, "avatcado_test_webhook", {}, sample);
  assert.equal(result.outcome, "uncertain");
});

for (const [vatNumber, source] of [["ESA15075062", "aeat"], ["DK29765790", "skat"]]) {
  for (const cached of [false, true]) {
    const status = cached ? "cached" : "fallback";
    test(source + " " + status + " retains the registry without claiming VIES confirmation", async t => {
      const sample = structuredClone(fixture("fallback"));
      const { data, meta } = sample.response.body;
      Object.assign(data, { country_code: vatNumber.slice(0, 2), vat_number: vatNumber, company: null });
      Object.assign(meta, { mode: null, source, source_status: status, cached, cached_at: cached ? data.requested_at : null });
      const result = await run(t, vat, { vatNumber }, sample, live);
      assert.equal(result.source, source);
      assert.equal(result.sourceStatus, status);
      assert.equal(result.outcome, "review");
      assert.equal(result.hasConsultationNumber, false);
      assert.equal(result.companyAvailable, false);
    });
  }
}
