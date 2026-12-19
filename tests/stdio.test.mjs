import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { assertSafe, key } from "./harness.mjs";

for (const [label, args, env] of [
  ["missing credential", [], {}], ["command line credential", [key], {}],
  ["invalid origin", [], { AVATCADO_API_KEY: key, AVATCADO_BASE_URL: "https://unexpected.invalid" }],
  ["wildcard permission", [], { AVATCADO_API_KEY: key, AVATCADO_MCP_WRITES: "*" }],
]) {
  test("stdio refuses " + label + " before sending a protocol message", () => {
    const child = spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8", env, timeout: 5000 });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /Avatcado/);
    assertSafe(child.stderr, "unexpected.invalid");
  });
}

test("real stdio client discovers read-only tools and runs offline examples", async () => {
  const transport = new StdioClientTransport({
    command: process.execPath, args: ["dist/cli.js", "--demo"],
    env: { AVATCADO_API_KEY: key, AVATCADO_MCP_WRITES: "avatcado_delete_webhook" }, stderr: "pipe",
  });
  const errors = [];
  transport.stderr.on("data", data => errors.push(data.toString()));
  const client = new Client({ name: "test-stdio", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 8);
    assert.ok(tools.every(tool => tool.annotations.readOnlyHint));
    for (const [vatNumber, expected] of [
      ["DE111111111", "registered"], ["DE000000000", "unregistered"],
      ["DE123", "malformed"], ["DE999999999", "unavailable"],
    ]) {
      const result = await client.callTool({ name: "avatcado_validate_vat", arguments: { vatNumber } });
      assert.equal(result.structuredContent.result.outcome, expected);
      assertSafe(result);
    }
  } finally { await client.close(); }
  assert.deepEqual(errors, []);
});
