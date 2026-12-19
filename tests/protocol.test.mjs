import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import test from "node:test";
import { assertSafe, key } from "./harness.mjs";

async function session(args, env, run) {
  const child = spawn(process.execPath, args, { env, timeout: 8000 });
  const errors = [];
  child.stderr.on("data", data => errors.push(data.length));
  const exit = once(child, "exit");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  try {
    await run(async (method, fields = {}) => {
      const current = ++id;
      const params = {
        ...fields,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientInfo": { name: "fixture", version: "1.0.0" },
          "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
        },
      };
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: current, method, params }) + "\n");
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, current);
      assertSafe(reply);
      return reply;
    });
  } finally { child.stdin.end(); }
  assert.equal((await exit)[0], 0);
  assert.deepEqual(errors, []);
}

test("modern stdio discovery and structured answers use the negotiated protocol", async () => {
  await session(["dist/cli.js", "--demo"], {}, async request => {
    const { result } = await request("server/discover");
    assert.ok(result.supportedVersions.includes("2026-07-28"));
    assert.equal(result.capabilities.tools.listChanged, false);
    const answer = await request("tools/call", {
      name: "avatcado_validate_vat", arguments: { vatNumber: "DE000000000" },
    });
    assert.equal(answer.result.resultType, "complete");
    assert.equal(answer.result.structuredContent.result.outcome, "unregistered");
    assert.deepEqual(JSON.parse(answer.result.content[0].text), answer.result.structuredContent);
  });
});

test("modern stdio approvals are single use and bound to arguments", async () => {
  const name = "avatcado_test_webhook";
  await session(["--import", "./tests/stdio-fixture.mjs", "dist/cli.js"],
    { AVATCADO_API_KEY: key, AVATCADO_MCP_WRITES: name }, async request => {
      const begin = async () => {
        const { result } = await request("tools/call", { name, arguments: {} });
        assert.equal(result.resultType, "input_required");
        assert.equal(result.inputRequests.confirmation.method, "elicitation/create");
        return result.requestState;
      };
      const confirm = (state, args = {}) => request("tools/call", {
        name, arguments: args, requestState: state,
        inputResponses: { confirmation: { action: "accept", content: { approve: true } } },
      });
      const original = await begin();
      const changed = await confirm(original, { requestId: "different" });
      assert.equal(changed.result.structuredContent.result.outcome, "declined");
      assert.equal((await confirm(original)).error.code, -32602);
      const accepted = await begin();
      const result = await confirm(accepted);
      assert.equal(result.result.structuredContent.result.outcome, "delivered");
      assert.equal((await confirm(accepted)).error.code, -32602);
    });
});
