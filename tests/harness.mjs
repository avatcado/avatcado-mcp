import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createAvatcadoServer } from "../dist/index.js";

export const fixtures = JSON.parse(readFileSync(new URL("./fixtures/contract-v1.json", import.meta.url), "utf8"));
export const key = "avat_test_sdk_fixture";
export const fixture = id => fixtures.cases.find(entry => entry.id === id);
export const response = entry => new Response(JSON.stringify(entry.response.body), {
  status: entry.response.status,
  headers: entry.response.headers,
});
export const writes = [
  "avatcado_submit_vat", "avatcado_submit_vat_batch", "avatcado_set_webhook",
  "avatcado_delete_webhook", "avatcado_test_webhook", "avatcado_replay_delivery",
];

export async function connect(options, approve) {
  const server = createAvatcadoServer(options);
  const client = new Client({ name: "avatcado-offline-check", version: "1.0.0" },
    { capabilities: approve ? { elicitation: { form: {} } } : {} });
  if (approve) client.setRequestHandler("elicitation/create", ({ params }) => approve(params));
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  return {
    client, server,
    async call(name, args = {}, options) {
      return await client.callTool({ name, arguments: args }, options);
    },
    async close() {
      await client.close();
      await server.close();
    },
  };
}

export function assertSafe(value, ...privateValues) {
  const serialized = JSON.stringify(value);
  for (const token of [key, fixtures.webhook_secret, "Berlin, Germany", "Test GmbH", "webhooks.example.test",
    "DE111111111", "DE000000000", "DE999999999", "whsec_synthetic", "sha256=", ...privateValues]) {
    assert.equal(serialized.includes(token), false, "A private value reached MCP output.");
  }
}

export function accept(params) {
  assertSafe(params);
  assert.equal(params.requestedSchema.properties.approve.type, "boolean");
  return { action: "accept", content: { approve: true } };
}
