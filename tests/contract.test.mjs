import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { connectContract, loopback, read, verifyCallbacks } from "../scripts/contract.mjs";

const fixtures = read(new URL("./fixtures/contract-v1.json", import.meta.url));
let suite;
before(async () => { suite = await connectContract(fixtures); });
after(async () => {
  try { await suite.finish(); }
  finally { await suite.close(); }
});

for (const entry of fixtures.cases)
  test("MCP contract " + entry.id, async () => suite.check(entry));

test("five authenticated receiver events with tamper and expiry controls", () => verifyCallbacks(fixtures));
test("isolated consumer requires explicit numeric loopback", () => {
  for (const url of [undefined, "", "https://api.avatcado.com", "http://127.0.0.1:0",
    "http://127.0.0.1:99999", "http://localhost:3000", "http://127.0.0.1:3000/extra"])
    assert.throws(() => loopback(url));
});
