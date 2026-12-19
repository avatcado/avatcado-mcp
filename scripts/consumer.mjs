// Run from a fresh install with contract.mjs and contract-v1.json beside this file.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { connectContract, loopback, read, verifyCallbacks } from "./contract.mjs";

async function installedCLI() {
  const transport = new StdioClientTransport({
    command: resolve("node_modules/.bin/avatcado-mcp"), args: ["--demo"], env: {}, stderr: "pipe",
  });
  const errors = [];
  transport.stderr.on("data", data => errors.push(data.length));
  const client = new Client({ name: "avatcado-consumer", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    assert.ok(tools.every(tool => tool.annotations.readOnlyHint && tool.outputSchema));
    for (const [name, args, expected] of [
      ["avatcado_validate_vat", { vatNumber: "DE111111111" }, "registered"],
      ["avatcado_validate_vat", { vatNumber: "DE000000000" }, "unregistered"],
      ["avatcado_validate_vat", { vatNumber: "DE999999999" }, "unavailable"],
      ["avatcado_validate_vat", { vatNumber: "DE123" }, "malformed"],
      ["avatcado_validate_vat", { vatNumber: "AU51824753556" }, "registered"],
      ["avatcado_validate_eori", { eoriNumber: "NL111111111" }, "registered"],
      ["avatcado_validate_vat_batch", { vatNumbers: ["DE111111111", "DE999999999"] }, "partial"],
      ["avatcado_get_vat_rate", { countryCode: "NL" }, "found"],
      ["avatcado_list_vat_rates", {}, "found"],
      ["avatcado_get_webhook", {}, "not_found"],
      ["avatcado_list_deliveries", {}, "found"],
      ["avatcado_get_delivery", { deliveryId: "00000000-0000-4000-8000-000000000001" }, "not_found"],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.structuredContent.result.outcome, expected);
    }
  } finally { await client.close(); }
  assert.equal(errors.length, 0);
}

async function main() {
  const args = process.argv.slice(2);
  assert.ok(!args.length || (args.length === 1 && args[0] === "--gateway"));
  const origin = args.length ? loopback(process.env.AVATCADO_BASE_URL) : undefined;
  const fixtures = read("contract-v1.json");
  if (!origin) await installedCLI();
  const host = await connectContract(fixtures, origin);
  try {
    await Promise.all(fixtures.cases.map(item => host.check(item)));
    await host.finish();
    if (!origin) verifyCallbacks(fixtures);
  } finally {
    await host.close();
  }
  console.log("Verified 53 MCP operations and five signed callbacks", origin ? "using loopback." : "offline.");
}

try { await main(); }
catch {
  console.error("Installed MCP consumer failed. Check the package, fixture version and optional loopback broker.");
  process.exitCode = 1;
}
