import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { validateMetadata, verifyReport, verifyFiles } from "../scripts/checks.mjs";

const pkg = JSON.parse(readFileSync("package.json"));
const listing = JSON.parse(readFileSync("server.json"));

test("the listing identifies an exact package and a server-managed secret", () => {
  validateMetadata(pkg, listing);
  const mismatch = structuredClone(listing);
  mismatch.packages[0].version = "1.2.3";
  assert.throws(() => validateMetadata(pkg, mismatch));
  const exposed = structuredClone(listing);
  exposed.packages[0].environmentVariables[0].isSecret = false;
  assert.throws(() => validateMetadata(pkg, exposed));
});

test("incomplete or skipped reports and damaged package contents fail verification", () => {
  assert.throws(() => verifyReport([]));
  assert.throws(() => verifyReport([{ name: "test", skip: true }]));
  assert.throws(() => verifyFiles(["package.json", "README.md"]));
  assert.throws(() => verifyFiles(["dist/index.js", "dist/cli.js", ".env"]));
});

test("the reviewed SDK must be the exact dependency-free release", async () => {
  const { verifyClient } = await import("../scripts/checks.mjs");
  const spec = { name: "@avatcado/node", version: "0.10.0" };
  verifyClient(spec);
  for (const extra of [
    { version: "0.9.0" }, { version: "0.10.0-rc.1" }, { version: "0.10.1" }, { version: undefined },
    { name: "unrelated" }, { dependencies: { surprise: "1" } }, { optionalDependencies: { surprise: "1" } },
  ]) assert.throws(() => verifyClient({ ...spec, ...extra }));
});

test("no registry metadata can silently add an origin or write permissions", () => {
  for (const change of [
    item => { item.packageArguments = [{ type: "positional", value: "--writes" }]; },
    item => { item.runtimeArguments = [{ type: "positional", value: "--eval" }]; },
    item => { item.environmentVariables[0].default = "unexpected"; },
    item => { item.registryBaseUrl = "https://example.test/"; },
  ]) {
    const other = structuredClone(listing);
    change(other.packages[0]);
    assert.throws(() => validateMetadata(pkg, other));
  }
  assert.throws(() => validateMetadata(pkg, { ...listing, remotes: [{ type: "streamable-http" }] }));
});
