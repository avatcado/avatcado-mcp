import assert from "node:assert/strict";
import { basename } from "node:path";

const suites = ["approval", "challenges", "contract", "evidence", "protocol", "receiver", "release", "results", "startup", "stdio", "transport"];

export function verifyReport(report) {
  assert.ok(report.length >= 163, "Mandatory test count was not reached.");
  assert.ok(report.every(row => row.passed && !row.skip && !row.todo), "A mandatory test failed or was skipped.");
  assert.equal(new Set(report.map(test => test.name)).size, report.length, "Duplicate test names.");
  for (const suite of suites)
    assert.ok(report.some(row => basename(row.file) === suite + ".test.mjs"), "Missing suite " + suite);
  assert.equal(report.filter(row => row.name.startsWith("MCP contract ")).length, 53);
  assert.ok(report.some(row => row.name === "five authenticated receiver events with tamper and expiry controls"));
}

export function verifyClient(spec) {
  assert.equal(spec.name, "@avatcado/node");
  assert.equal(spec.version, "0.10.0", "Verify the reviewed Node 0.10.0 release candidate.");
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    assert.deepEqual(spec[field] ?? {}, {}, "Review unexpected SDK dependencies.");
  }
  assert.deepEqual(spec.bundleDependencies ?? spec.bundledDependencies ?? [], []);
}

export function validateMetadata(pkg, listing) {
  assert.equal(pkg.name, "@avatcado/mcp");
  assert.equal(pkg.license, "MIT");
  assert.equal(pkg.bin["avatcado-mcp"].replace(/^\.\//, ""), "dist/cli.js");
  assert.equal(listing.name, "io.github.avatcado/avatcado-mcp");
  assert.equal(listing.name, pkg.mcpName);
  assert.equal(listing.version, pkg.version);
  assert.equal(listing.packages.length, 1);
  assert.equal(listing.remotes, undefined);
  const item = listing.packages[0];
  assert.deepEqual(Object.keys(item).sort(), ["environmentVariables", "identifier", "registryType", "transport", "version"]);
  assert.equal(item.identifier, pkg.name);
  assert.equal(item.version, pkg.version);
  assert.equal(item.registryType, "npm");
  assert.deepEqual(item.transport, { type: "stdio" });
  assert.deepEqual(Object.keys(item.environmentVariables[0]).sort(), ["description", "format", "isRequired", "isSecret", "name"]);
  assert.equal(item.environmentVariables.length, 1);
  assert.equal(item.environmentVariables[0].name, "AVATCADO_API_KEY");
  assert.equal(item.environmentVariables[0].isSecret, true);
  assert.equal(item.environmentVariables[0].isRequired, true);
  assert.equal(item.environmentVariables[0].value, undefined);
  assert.equal(pkg.dependencies["@avatcado/node"], "^0.10.0");
  for (const spec of Object.values(pkg.dependencies)) assert.match(spec, /^\^\d+\.\d+\.\d+$/);
}

export function verifyFiles(files) {
  const modules = ["index", "config", "approval", "results", "demo", "cli"];
  const expected = [
    "package.json", "server.json", "README.md", "LICENSE", "CHANGELOG.md",
    ...modules.flatMap(name => ["dist/" + name + ".js", "dist/" + name + ".d.ts"]),
  ];
  assert.deepEqual(files.slice().sort(), expected.sort(), "Missing or unexpected archive contents.");
}
