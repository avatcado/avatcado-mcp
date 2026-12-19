// Launch the installed executable as a local MCP host would. No account or network is required.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const server = fileURLToPath(new URL("./cli.js", import.meta.resolve("@avatcado/mcp")));
const transport = new StdioClientTransport({
  command: process.execPath, args: [server, "--demo"], env: {},
});
const client = new Client({ name: "avatcado-example", version: "1.0.0" });
try {
  await client.connect(transport);
  const { tools } = await client.listTools();
  assert.ok(tools.every(tool => tool.annotations.readOnlyHint));

  for (const [vatNumber, expected] of [
    ["DE111111111", "registered"], ["DE000000000", "unregistered"],
    ["DE123", "malformed"], ["DE999999999", "unavailable"],
  ]) {
    const reply = await client.callTool({ name: "avatcado_validate_vat", arguments: { vatNumber } });
    const check = reply.structuredContent.result;
    assert.equal(check.outcome, expected);
    console.log(check.outcome);
  }
} finally {
  await client.close();
}
