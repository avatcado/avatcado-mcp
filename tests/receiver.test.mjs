import assert from "node:assert/strict";
import test from "node:test";
import { receive } from "../examples/receiver.mjs";
import { fixtures } from "./harness.mjs";

test("receiver verifies exact bytes, ignores repeated work and refuses tampering", async t => {
  const accepted = new Map();
  const inbox = {
    async acceptOnce(id, event) {
      if (!accepted.has(id)) accepted.set(id, event.event);
    },
  };
  const time = t.mock.method(Date, "now");
  for (const { body, headers } of fixtures.cases.flatMap(item => item.callbacks ?? [])) {
    time.mock.mockImplementation(() => Number(headers["x-avatcado-timestamp"]) * 1000);
    const payload = { rawBody: Buffer.from(body), headers, signingSecret: fixtures.webhook_secret, inbox };
    assert.equal(await receive(payload), 204);
    assert.equal(await receive(payload), 204);
    assert.equal(await receive({ ...payload, rawBody: Buffer.from(body + " ") }), 400);
  }
  assert.equal(accepted.size, 3);
});
