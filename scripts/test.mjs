import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { run } from "node:test";
import { verifyReport } from "./checks.mjs";

const files = readdirSync("tests").filter(name => name.endsWith(".test.mjs")).sort()
  .map(name => "tests/" + name);
const report = [];
for await (const { type, data } of run({ files, timeout: 30000 })) {
  if (type !== "test:pass" && type !== "test:fail") continue;
  if (type === "test:fail") console.error("Failed check", data.name);
  report.push({ name: data.name, file: data.file, passed: type === "test:pass", skip: data.skip, todo: data.todo });
}
verifyReport(report);
for (const marker of ["skip", "todo"])
  assert.throws(() => verifyReport([...report.slice(1), { ...report[0], [marker]: true }]));
assert.throws(() => verifyReport(report.filter(row => !row.name.startsWith("MCP contract "))));
console.log("Passed", report.length, "checks including 53 contract cases, five signed events and failure controls.");
