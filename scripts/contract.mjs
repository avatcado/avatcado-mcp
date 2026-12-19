// Public contract adapter. All inputs are synthetic and the standard CLI never reads this module.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createAvatcadoServer, writeTools } from "@avatcado/mcp";
import { verifyWebhook } from "@avatcado/node";

const credential = "avat_test_sdk_fixture";
const approvedReceiver = "https://webhooks.example.test/receive";
const operations = {
  validateVatNumber: "avatcado_validate_vat",
  validateEoriNumber: "avatcado_validate_eori",
  batchValidateVatNumbers: "avatcado_validate_vat_batch",
  listVatRates: "avatcado_list_vat_rates",
  getVatRateByCountry: "avatcado_get_vat_rate",
  asyncValidateVatNumber: "avatcado_submit_vat",
  asyncBatchValidateVatNumbers: "avatcado_submit_vat_batch",
  getWebhookConfig: "avatcado_get_webhook",
  putWebhookConfig: "avatcado_set_webhook",
  deleteWebhookConfig: "avatcado_delete_webhook",
  testWebhook: "avatcado_test_webhook",
  listWebhookDeliveries: "avatcado_list_deliveries",
  getWebhookDelivery: "avatcado_get_delivery",
  replayWebhookDelivery: "avatcado_replay_delivery",
};

export function read(path) {
  const fixtures = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(fixtures.version, 1);
  assert.equal(fixtures.cases.length, 53);
  assert.equal(new Set(fixtures.cases.map(item => item.id)).size, 53);
  assert.deepEqual(new Set(fixtures.cases.map(item => item.operation)), new Set(Object.keys(operations)));
  return fixtures;
}

export function loopback(origin) {
  if (typeof origin !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) ||
    !URL.canParse(origin) || Number(origin.split(":").at(-1)) > 65535)
    throw new Error("Provide an explicit loopback broker address.");
  return origin;
}

function callFor({ request, operation }) {
  const name = operations[operation];
  assert.ok(name);
  const target = new URL(request.path, "https://api.avatcado.com");
  const parts = target.pathname.split("/");
  const args = { requestId: request.headers["x-request-id"] };
  for (const [field, value] of [...target.searchParams, ...Object.entries(request.body ?? {})]) {
    if (field === "url") {
      assert.equal(value, approvedReceiver);
      continue;
    }
    const key = field.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    args[key] = value === "true" || value === "false" ? value === "true" : key === "limit" ? Number(value) : value;
  }
  if (operation === "getVatRateByCountry") args.countryCode = parts[3];
  if (["getWebhookDelivery", "replayWebhookDelivery"].includes(operation)) args.deliveryId = parts[4];
  return { name, arguments: args };
}

function observe(reply, entry) {
  const { response, operation } = entry;
  const { data, error, meta } = response.body;
  const actual = reply.structuredContent.result;
  assert.equal(actual.requestId, meta.request_id);
  assert.equal(Boolean(reply.isError), Boolean(error));
  const text = JSON.stringify(reply);
  assert.equal(/avat_test_|vtly_|whsec_|sha256=|signing_secret|webhooks.example.test|Berlin, Germany|Test GmbH|DE\d{9}/i.test(text), false);
  if (error) {
    assert.equal(actual.code, error.code);
    const outcomes = {
      invalid_vat_format: "malformed", invalid_eori_format: "malformed",
      upstream_unavailable: "unavailable", upstream_member_state_unavailable: "unavailable",
      rate_limit_exceeded: "rate_limited", burst_limit_exceeded: "rate_limited",
      unauthorized: "unauthorized", not_found: "not_found", forbidden: "forbidden",
      tier_insufficient: "forbidden", webhook_not_configured: "not_configured",
    };
    assert.equal(actual.outcome, outcomes[error.code]);
    if (response.headers["retry-after"]) assert.equal(actual.retryAfterSeconds, Number(response.headers["retry-after"]));
    return;
  }
  if (["validateVatNumber", "validateEoriNumber"].includes(operation)) {
    assert.equal(actual.outcome, meta.stale || meta.source_status !== "live" ? "review" :
      data.valid ? "registered" : "unregistered");
    assert.equal(actual.simulated, meta.mode === "test");
    assert.equal(actual.sourceStatus, meta.source_status);
    assert.equal(actual.source, meta.source);
    assert.equal(actual.cached, meta.cached);
    assert.equal(actual.stale, meta.stale);
    assert.equal(actual.companyAvailable, data.company !== null);
    if (operation === "validateVatNumber") assert.equal(actual.hasConsultationNumber, Boolean(data.consultation_number));
  } else if (operation === "batchValidateVatNumbers") {
    assert.equal(actual.total, data.summary.total);
    assert.equal(actual.failed, data.summary.failed);
    assert.equal(actual.succeeded, data.summary.succeeded);
    assert.equal(actual.results.length, data.results.length);
    for (const [index, item] of data.results.entries()) {
      assert.equal(actual.results[index].index, index);
      if (item.error) assert.equal(actual.results[index].code, item.error.code);
      else assert.equal(actual.results[index].sourceStatus, item.meta.source_status);
    }
  } else if (["getVatRateByCountry", "listVatRates"].includes(operation)) {
    const rates = Array.isArray(data) ? data : [data];
    assert.equal(actual.count, rates.length);
    assert.deepEqual(actual.rates.map(item => item.standardRate), rates.map(item => item.standard_rate));
    assert.deepEqual(actual.rates.map(item => item.otherRates), rates.map(item => item.other_rates));
  } else if (operation === "asyncValidateVatNumber") {
    assert.equal(actual.jobId, data.request_id);
    assert.equal(actual.outcome, data.status);
  } else if (operation === "asyncBatchValidateVatNumbers") {
    assert.equal(actual.batchId, data.batch_id);
    assert.equal(actual.accepted, data.accepted);
    assert.deepEqual(actual.rejected, data.rejected.map(item => item.error.code));
  } else if (["getWebhookConfig", "putWebhookConfig"].includes(operation)) {
    assert.equal(actual.enabled, data.enabled);
    assert.equal(actual.createdAt, data.created_at);
  } else if (operation === "deleteWebhookConfig") {
    assert.equal(actual.outcome, "deleted");
  } else if (operation === "listWebhookDeliveries") {
    assert.equal(actual.hasMore, data.has_more);
    assert.deepEqual(actual.deliveries.map(item => item.id), data.deliveries.map(item => item.id));
  } else if (operation === "getWebhookDelivery") {
    assert.equal(actual.id, data.id);
    assert.equal(actual.success, data.success);
  } else {
    assert.ok(["testWebhook", "replayWebhookDelivery"].includes(operation));
    assert.equal(actual.outcome, data.success ? "delivered" : "failed");
    assert.equal(actual.statusCode, data.status_code);
  }
}

export async function connectContract(fixtures, origin) {
  const loop = origin ? loopback(origin) : null;
  const remaining = new Map(fixtures.cases.map(item => [item.request.headers["x-request-id"], item]));
  assert.equal(remaining.size, fixtures.cases.length);
  const server = createAvatcadoServer({
    apiKey: credential, writes: writeTools, webhookUrl: approvedReceiver, timeoutMs: 60000,
    fetch: async (url, init) => {
      const target = new URL(url);
      assert.equal(target.origin, "https://api.avatcado.com");
      const headers = new Headers(init.headers);
      assert.equal(headers.get("authorization"), "Bearer " + credential);
      const requestId = headers.get("x-request-id");
      const { request, response } = remaining.get(requestId);
      assert.equal(init.redirect, "manual");
      assert.equal(target.pathname + target.search, request.path);
      assert.equal(init.method, request.method);
      for (const [name, value] of Object.entries(request.headers)) assert.equal(headers.get(name), value);
      assert.deepEqual(init.body === undefined ? undefined : JSON.parse(init.body), request.body);
      remaining.delete(requestId);
      if (loop) return fetch(loop + request.path, { ...init, redirect: "error" });
      return new Response(JSON.stringify(response.body), { status: response.status, headers: response.headers });
    },
  });
  const client = new Client({ name: "avatcado-contract", version: "1.0.0" },
    { capabilities: { elicitation: { form: {} } } });
  // This is a fixture-only client. A real host must ask its user.
  client.setRequestHandler("elicitation/create", () => ({ action: "accept", content: { approve: true } }));
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    async check(entry) {
      const reply = await client.callTool(callFor(entry), { timeout: 90000 });
      observe(reply, entry);
    },
    async finish() {
      assert.equal(remaining.size, 0);
      if (loop) {
        const response = await fetch(loop + "/__sdk/callbacks", {
          redirect: "error", signal: AbortSignal.timeout(10000), headers: { authorization: "Bearer " + credential },
        });
        assert.equal(response.status, 200);
        verifyCallbacks(fixtures, await response.json());
      }
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

export function verifyCallbacks(fixtures, actual) {
  const expected = fixtures.cases.flatMap(item => item.callbacks ?? []);
  assert.equal(expected.length, 5);
  const events = actual === undefined ? expected : actual;
  assert.deepEqual(events, expected);
  for (const { body, headers } of events) {
    const options = { body: Buffer.from(body), headers, secret: fixtures.webhook_secret,
      now: Number(headers["x-avatcado-timestamp"]) };
    const result = verifyWebhook(options);
    assert.equal(result.error, null);
    assert.equal(result.data.event, JSON.parse(body).event);
    assert.equal(verifyWebhook({ ...options, body: Buffer.from(body + " ") }).data, null);
    assert.equal(verifyWebhook({ ...options, now: options.now + 301 }).data, null);
  }
}
