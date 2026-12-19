import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { validateMetadata, verifyClient, verifyFiles } from "./checks.mjs";

const work = resolve(process.argv[2]);
const destination = resolve(process.argv[3]);
const sdk = join(work, "reviewed/client.tgz");
const project = join(work, "project");
const consumer = join(work, "consumer");
const installer = join(work, "resolve");
for (const path of [project, consumer, installer]) mkdirSync(path);

const json = path => JSON.parse(readFileSync(path, "utf8"));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");
const sha = path => createHash("sha256").update(readFileSync(path)).digest("hex");
function run(cwd, command, args) {
  try {
    return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  } catch (error) {
    if (args.some(arg => arg.endsWith("/tsc"))) process.stderr.write(error.stdout ?? "");
    throw new Error("A mandatory command failed. Check the preceding diagnostics.");
  }
}
const npm = (cwd, ...args) => run(cwd, "npm", ["--ignore-scripts", "--no-audit", "--no-fund", ...args]);
const pkg = json("package.json");
validateMetadata(pkg, json("server.json"));
const sdkSpec = JSON.parse(run(work, "tar", ["-xOf", sdk, "package/package.json"]));
verifyClient(sdkSpec);

// Materialize the development lock with the exact reviewed SDK, never a public version with the same name.
for (const source of ["src", "scripts", "examples", "tests", "LICENSE", "README.md", "CHANGELOG.md", "tsconfig.json", "server.json"])
  cpSync(source, join(project, source), { recursive: true });
const manifest = structuredClone(pkg);
delete manifest.dependencies["@avatcado/node"];
const lock = json("scripts/dependencies.lock.json");
assert.deepEqual(lock.packages[""].dependencies, manifest.dependencies);
assert.deepEqual(lock.packages[""].devDependencies, manifest.devDependencies);
for (const [name, dependency] of Object.entries(lock.packages)) {
  if (!name) continue;
  assert.ok(dependency.resolved.startsWith("https://registry.npmjs.org/"));
  assert.match(dependency.integrity, /^sha512-/);
}
save(join(project, "package.json"), manifest);
save(join(project, "package-lock.json"), lock);
npm(project, "ci");
npm(project, "install", "--offline", "--no-save", sdk);
copyFileSync("package.json", join(project, "package.json"));
const sdkPath = "node_modules/@avatcado/node/package.json";
assert.deepEqual(json(join(project, sdkPath)), sdkSpec);
run(project, process.execPath, ["node_modules/typescript/bin/tsc", "--project", "tsconfig.json"]);
console.log(run(project, process.execPath, ["scripts/test.mjs"]).trim());
const expected = "registered\nunregistered\nmalformed\nunavailable";
assert.equal(run(project, process.execPath, ["examples/offline.mjs"]).trim(), expected);

const [report] = JSON.parse(npm(project, "pack", "--json", "--pack-destination", work));
assert.equal(report.filename, "avatcado-mcp-" + pkg.version + ".tgz");
const artifact = join(work, report.filename);
const contents = report.files.map(item => item.path);
verifyFiles(contents);
assert.throws(() => verifyFiles(contents.filter(name => name !== "dist/cli.js")));
assert.throws(() => verifyFiles([...contents, ".env"]));
assert.equal(readFileSync(join(project, "dist/cli.js"), "utf8").startsWith("#!/usr/bin/env node\n"), true);

// Resolve both exact archives with reviewed entries for public packages.
const dependencies = {
  "@avatcado/mcp": "file:../" + report.filename,
  "@avatcado/node": "file:../reviewed/client.tgz",
  "@modelcontextprotocol/client": lock.packages["node_modules/@modelcontextprotocol/client"].version,
};
save(join(installer, "package.json"), { private: true, type: "module", dependencies });
const consumerLock = structuredClone(lock);
consumerLock.packages[""] = { dependencies };
save(join(installer, "package-lock.json"), consumerLock);
npm(installer, "install", "--offline", "--package-lock-only");
for (const [name, entry] of Object.entries(json(join(installer, "package-lock.json")).packages)) {
  if (!name || name === "node_modules/@avatcado/node" || name === "node_modules/@avatcado/mcp") continue;
  assert.equal(entry.integrity, lock.packages[name].integrity, "Unreviewed consumer dependency.");
  assert.equal(entry.resolved, lock.packages[name].resolved);
}
for (const name of ["package.json", "package-lock.json"]) copyFileSync(join(installer, name), join(consumer, name));
npm(consumer, "ci", "--offline");
npm(consumer, "ls", "--all", "--omit=dev", "--offline");
const resolved = json(join(consumer, "package-lock.json")).packages;
for (const [name, file] of [["@avatcado/node", sdk], [pkg.name, artifact]]) {
  const digest = "sha512-" + createHash("sha512").update(readFileSync(file)).digest("base64");
  assert.equal(resolved["node_modules/" + name].integrity, digest);
}
assert.equal(json(join(consumer, sdkPath)).version, "0.10.0");
assert.equal(Object.keys(resolved).filter(path => path.endsWith("node_modules/@avatcado/node")).length, 1);
const installed = join(consumer, "node_modules", pkg.name);
validateMetadata(json(join(installed, "package.json")), json(join(installed, "server.json")));
for (const source of contents) {
  if (source !== "package.json") assert.equal(sha(join(installed, source)), sha(join(project, source)));
}
for (const source of ["consumer.mjs", "contract.mjs", "consumer.mts"]) copyFileSync(join("scripts", source), join(consumer, source));
copyFileSync("tests/fixtures/contract-v1.json", join(consumer, "contract-v1.json"));
copyFileSync("examples/offline.mjs", join(consumer, "offline.mjs"));
run(consumer, process.execPath, [
  join(project, "node_modules/typescript/bin/tsc"), "--target", "ES2023", "--module", "NodeNext",
  "--strict", "--noEmit", "--types", "node", "--typeRoots", join(project, "node_modules/@types"), "consumer.mts",
]);
assert.equal(run(consumer, process.execPath, ["offline.mjs"]).trim(), expected);
console.log(run(consumer, process.execPath, ["consumer.mjs"]).trim());
const negative = spawnSync(process.execPath, ["consumer.mjs", "--gateway"], { cwd: consumer, env: {}, encoding: "utf8" });
assert.equal(negative.status, 1);
assert.match(negative.stderr, /loopback broker/);
copyFileSync(artifact, join(destination, report.filename));
console.log("Verified", report.filename, sha(artifact));
console.log("Installed consumer", consumer);
