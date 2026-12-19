// Load only in an isolated child process. The production binary has no fixture endpoint control.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const fixtures = JSON.parse(readFileSync(new URL("./fixtures/contract-v1.json", import.meta.url)));
let count = 0;
globalThis.fetch = async (url, init) => {
  count++;
  assert.equal(count, 1);
  assert.equal(url, "https://api.avatcado.com/v1/webhooks/test");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  const { response } = fixtures.cases.find(entry => entry.id === "hooks-test");
  return Response.json(response.body, { status: response.status, headers: response.headers });
};
process.once("exit", () => { if (count !== 1) process.exitCode = 1; });
