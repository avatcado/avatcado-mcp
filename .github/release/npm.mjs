// Release jobs consume an approved tarball. Never check out a PR, rebuild the
// package in the publisher, run its scripts or pass it registry credentials.
import assert from "node:assert/strict";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { setTimeout as sleep } from "node:timers/promises";

const repository = "avatcado/avatcado-mcp";
const repoId = 1503269439;
const ownerId = 295582348;
const packageName = "@avatcado/mcp";
const registry = "https://registry.npmjs.org";
const baseName = packageName.split("/")[1];
const escapedName = packageName.replace("/", "%2f");
const sha = /^[a-f0-9]{40}$/;
const hash = (data) => createHash("sha256").update(data).digest("hex");
const fileFor = ({ version }) => "avatcado-mcp-" + version + ".tgz";
const maxSize = 25 * 1024 * 1024;

function id(value) {
  assert.match(value, /^[1-9]\d{0,15}$/);
  assert.ok(Number.isSafeInteger(Number(value)));
  return Number(value);
}
// Restrict follow-up releases to the existing stable patch line.
function patchNumber(version) {
  assert.match(version, /^0\.1\.(?:0|[1-9]\d{0,3})$/);
  return Number(version.slice(4));
}
export function parseRelease(env) {
  assert.equal(env.RELEASE_ENABLED, "true");
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(id(env.GITHUB_REPOSITORY_ID), repoId);
  assert.equal(id(env.GITHUB_REPOSITORY_OWNER_ID), ownerId);
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(
    env.GITHUB_WORKFLOW_REF,
    repository + "/.github/workflows/publish.yml@refs/heads/main",
  );
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  assert.equal(id(env.GITHUB_ACTOR_ID), id(env.RELEASE_ACTOR_ID));
  assert.equal(id(env.RELEASE_APPROVER_ID), 371061741);
  assert.equal(id(env.RELEASE_ACTOR_ID), 371108637);
  assert.equal(env.GITHUB_REF_PROTECTED, "true");
  assert.equal(env.GITHUB_WORKFLOW_SHA, env.GITHUB_SHA);
  const input = JSON.parse(env.RELEASE_INPUTS);
  assert.deepEqual(Object.keys(input).sort(), [
    "artifact",
    "commit",
    "digest",
    "pr",
    "run",
    "version",
  ]);
  for (const name of ["run", "artifact", "pr"]) id(input[name]);
  assert.match(input.commit, sha);
  assert.equal(input.commit, env.GITHUB_SHA);
  assert.match(input.digest, /^[0-9a-f]{64}$/);
  if (patchNumber(input.version)) assert.equal(bootstrapMode(env), "");
  assert.ok(Object.values(input).every((value) => typeof value === "string"));
  return input;
}

export async function unclaimed(input, request = fetch) {
  const base = registry + "/" + escapedName;
  for (const url of [base, base + "/" + input.version]) {
    const response = await request(url, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    assert.ok(!response.redirected && (!response.url || response.url === url));
    assert.equal(response.status, 404);
  }
}
function bootstrapMode(env) {
  const mode = env.AVATCADO_NPM_BOOTSTRAP ?? "";
  assert.ok(mode === "" || mode === "sign");
  return mode;
}
function purpose(mode) {
  assert.ok(mode === "" || mode === "sign");
  return mode ? "npm-" + mode : "npm";
}

async function reservation(env, read, build, approval, statuses, input) {
  assert.equal(build.workflow_id, 460383504);
  assert.equal(approval.creator.login, "avatcado-sdk-reporter[bot]");
  assert.equal(approval.creator.type, "Bot");
  assert.equal(
    approval.url,
    "https://api.github.com/repos/" + repository + "/statuses/" + input.commit,
  );
  assert.ok(Number.isSafeInteger(approval.id) && approval.id > 0);
  assert.equal(
    statuses.filter((s) => s.context.toLowerCase().startsWith("avatcado release / npm"))
      .length,
    1,
  );
  const prefix = "refs/avatcado/releases/" + hash(repository + "@" + input.version) + "/";
  const claims = await read("git/matching-refs/" + prefix.slice(5));
  assert.equal(claims.length, 1);
  assert.equal(claims[0].ref, prefix + approval.id);
  assert.equal(claims[0].object.type, "commit");
  assert.equal(claims[0].object.sha, input.commit);
  const page = await read(
    "actions/workflows/publish.yml/runs?event=workflow_dispatch&branch=main&head_sha=" +
      input.commit +
      "&per_page=100",
  );
  assert.equal(page.total_count, 1);
  assert.equal(page.workflow_runs.length, 1);
  const [run] = page.workflow_runs;
  assert.equal(run.id, id(env.GITHUB_RUN_ID));
  assert.equal(run.run_attempt, 1);
  assert.equal(run.path, ".github/workflows/publish.yml");
  assert.equal(run.event, "workflow_dispatch");
  assert.equal(run.head_sha, input.commit);
  assert.equal(run.head_branch, "main");
  checkRepo(run.repository);
  checkRepo(run.head_repository);
  assert.equal(run.actor.id, 371108637);
  assert.equal(run.triggering_actor.id, 371108637);
}

function reviewedNpm() {
  assert.equal(process.version, "v24.24.0");
  const root = join(dirname(process.execPath), "../lib/node_modules/npm");
  const source = join(root, "node_modules/libnpmpublish/lib/provenance.js");
  assert.equal(
    hash(readFileSync(join(root, "package.json"))),
    "7a9fb7144e75e759b715ed56a7bfb102382bb3282b96ecc2c6a3436336881c94",
  );
  assert.equal(
    hash(readFileSync(join(root, "node_modules/sigstore/package.json"))),
    "f793d1839fefb34a51abc41403240e4d32a9b4e31aeb3612f32dd0a24a9a8d50",
  );
  assert.equal(
    hash(readFileSync(source)),
    "ee9b1bc8e3f636fbaf5138a3e183ce3c6d42bb5dd57ab004578e534dd08da46b",
  );
  assert.equal(
    realpathSync(join(dirname(process.execPath), "npm")),
    join(root, "bin/npm-cli.js"),
  );
  return source;
}

export async function signBytes(input, data, generate) {
  verifyBytes(input, data);
  const subject = [
    {
      name: "pkg:npm/" + packageName.replace("@", "%40") + "@" + input.version,
      digest: { sha512: createHash("sha512").update(data).digest("hex") },
    },
  ];
  const bundle = await generate(subject, { retry: false, timeout: 60000 });
  assert.ok(bundle.verificationMaterial.certificate.rawBytes);
  assert.equal(bundle.verificationMaterial.tlogEntries.length, 1);
  assert.equal(bundle.dsseEnvelope.payloadType, "application/vnd.in-toto+json");
  const statement = JSON.parse(
    Buffer.from(bundle.dsseEnvelope.payload, "base64").toString("utf8"),
  );
  assert.deepEqual(statement.subject, subject);
  assert.equal(statement.predicateType, "https://slsa.dev/provenance/v1");
  const build = statement.predicate.buildDefinition;
  assert.deepEqual(build.externalParameters.workflow, {
    repository: "https://github.com/" + repository,
    path: ".github/workflows/publish.yml",
    ref: "refs/heads/main",
  });
  assert.equal(build.resolvedDependencies[0].digest.gitCommit, input.commit);
  return JSON.stringify(bundle);
}

export function grant(input, mode = "") {
  return hash(
    [
      "v1",
      purpose(mode),
      repoId,
      input.commit,
      input.pr,
      input.run,
      input.artifact,
      input.digest,
      input.version,
    ].join("\n"),
  );
}

function checkRepo(repo) {
  assert.equal(repo.id, repoId);
  assert.equal(repo.owner.id, ownerId);
  assert.equal(repo.full_name, repository);
}

export async function authorize(env, read, now) {
  const input = parseRelease(env);
  const { commit, pr, run, artifact, digest } = input;
  const [main, pull, build, record, statuses] = await Promise.all([
    read("commits/main"),
    read("pulls/" + pr),
    read("actions/runs/" + run),
    read("actions/artifacts/" + artifact),
    read("commits/" + commit + "/statuses?per_page=100"),
  ]);
  assert.equal(main.sha, commit);
  assert.match(main.commit.tree.sha, sha);
  checkRepo(pull.base.repo);
  assert.equal(pull.base.ref, "main");
  assert.equal(pull.number, id(pr));
  assert.equal(pull.merged, true);
  assert.equal(pull.merge_commit_sha, commit);
  assert.match(pull.head.sha, sha);
  checkRepo(pull.head.repo);
  checkRepo(build.head_repository);
  checkRepo(build.repository);
  assert.equal(main.parents.length, 1);
  assert.match(main.parents[0].sha, sha);
  assert.equal(record.workflow_run.head_repository_id, repoId);
  assert.equal(build.path, ".github/workflows/ci.yml");
  assert.equal(build.event, "pull_request");
  assert.equal(build.id, id(run));
  assert.equal(build.head_sha, pull.head.sha);
  assert.equal(build.run_attempt, 1);
  assert.equal(build.status, "completed");
  assert.equal(build.conclusion, "success");
  assert.equal(record.id, id(artifact));
  assert.equal(record.expired, false);
  assert.ok(
    Number.isSafeInteger(record.size_in_bytes) &&
      record.size_in_bytes > 0 &&
      record.size_in_bytes <= maxSize,
  );
  assert.match(record.digest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(record.workflow_run.id, build.id);
  assert.equal(record.workflow_run.head_sha, pull.head.sha);
  assert.equal(record.workflow_run.repository_id, repoId);
  const filename = fileFor(input);
  const tested = record.name.slice(10, 50);
  assert.match(tested, sha);
  assert.equal(record.name, "candidate-" + tested + "-" + digest + "-" + filename);
  const merge = await read("git/commits/" + tested);
  assert.equal(merge.sha, tested);
  assert.equal(merge.tree.sha, main.commit.tree.sha);
  assert.equal(merge.parents.length, 2);
  assert.equal(merge.parents[1].sha, pull.head.sha);
  assert.equal(merge.parents[0].sha, main.parents[0].sha);
  // Only the latest status in this context counts, including revocations.
  const mode = bootstrapMode(env);
  const context = "Avatcado release / " + purpose(mode);
  assert.ok(Array.isArray(statuses) && statuses.length < 100);
  const approval = statuses.find((s) => s.context.toLowerCase() === context.toLowerCase());
  assert.equal(approval.context, context);
  assert.equal(approval.creator.id, id(env.RELEASE_APPROVER_ID));
  assert.equal(approval.state, "success");
  assert.equal(approval.description, purpose(mode) + " " + grant(input, mode));
  if (mode) await reservation(env, read, build, approval, statuses, input);
  const age = (now ?? Date.now()) - Date.parse(approval.created_at);
  assert.ok(age >= 0 && age < 3600000);
  return { ...input, filename };
}

function verifyBytes(input, data) {
  assert.ok(data.length > 0 && data.length <= maxSize);
  assert.equal(hash(data), input.digest);
}

export function checkPackage(input, data, pkg) {
  verifyBytes(input, data);
  assert.equal(pkg.name, packageName);
  assert.equal(pkg.version, input.version);
  assert.ok(!pkg.private);
  assert.equal(pkg.repository.type, "git");
  assert.equal(pkg.repository.url, "https://github.com/" + repository + ".git");
  assert.deepEqual(pkg.publishConfig, { access: "public" });
}

// The unprivileged verification job decodes the short, plain USTAR paths
// emitted by npm pack. No member is ever extracted or executed.
export function contents(data) {
  const tar = gunzipSync(data, { maxOutputLength: 4 * 1024 * 1024 });
  const entries = [];
  let pos = 0;
  while (pos + 1024 < tar.length) {
    const header = tar.subarray(pos, pos + 512);
    const octal = (offset, length) => {
      const field = header.subarray(offset, offset + length).toString("latin1");
      assert.match(field, /^[0-7]+ \0$/);
      return parseInt(field, 8);
    };
    assert.equal(header.subarray(257, 265).toString("latin1"), "ustar\0" + "00");
    assert.equal(header[156], 48);
    assert.ok(header.subarray(157, 257).every((b) => b === 0));
    assert.ok(header.subarray(345).every((b) => b === 0));
    const end = header.indexOf(0);
    assert.ok(end > 0 && end < 100 && header.subarray(end, 100).every((b) => b === 0));
    const name = header.subarray(0, end).toString("latin1");
    assert.equal(
      octal(148, 8),
      header.reduce((s, n, i) => s + (i >= 148 && i < 156 ? 32 : n), 0),
    );
    assert.ok([420, 493].includes(octal(100, 8)));
    const size = octal(124, 12);
    pos += 512;
    const next = pos + 512 * Math.ceil(size / 512);
    assert.ok(entries.length < 64 && size > 0 && next <= tar.length - 1024);
    assert.ok(tar.subarray(pos + size, next).every((b) => b === 0));
    entries.push([name, tar.subarray(pos, pos + size)]);
    pos = next;
  }
  assert.equal(pos + 1024, tar.length);
  assert.ok(tar.subarray(pos).every((b) => b === 0));
  return entries;
}

export function checkCopy(readme, notes, version = "0.1.0") {
  const patch = patchNumber(version);
  const start = "# Changelog\n\n## Unreleased\n\n## " + version + "\n\n";
  assert.ok(notes.startsWith(start));
  let body = notes.slice(start.length);
  if (patch) {
    const boundary = body.indexOf("\n\n## 0.1." + (patch - 1) + "\n\n");
    assert.ok(boundary > 0);
    body = body.slice(0, boundary);
  }
  assert.ok(body.trim() && !/^## /m.test(body));
  assert.ok(readme.includes(packageName));
  assert.doesNotMatch(
    readme + "\n" + body,
    /candidate|unreleased|after publication|in preparation|not (?:yet )?published|unpublished|(?:release|publication|listing|distribution|package) (?:is |are )?pending/i,
  );
}

export function checkContents(entries, notes) {
  const files = new Map(entries);
  assert.equal(files.size, entries.length);
  const text = (name) =>
    new TextDecoder("utf-8", { fatal: true }).decode(files.get("package/" + name));
  const readme = text("README.md");

  const expected = ["README.md", "LICENSE", "package.json"];
  const pkg = JSON.parse(text("package.json"));
  checkCopy(readme, notes, pkg.version);
  assert.equal(pkg.license, "MIT");
  for (const script of ["preinstall", "install", "postinstall", "prepare"])
    assert.ok(!Object.hasOwn(pkg.scripts ?? {}, script));
  if (packageName === "@avatcado/mcp") {
    assert.equal(pkg.author, "Remco de Jongh");
    assert.deepEqual(pkg.bin, { "avatcado-mcp": "./dist/cli.js" });
    assert.equal(pkg.dependencies["@avatcado/node"], "^0.10.0");
    assert.equal(pkg.mcpName, "io.github.avatcado/avatcado-mcp");
    assert.match(text("dist/cli.js"), /^#!\/usr\/bin\/env node\n/);
    const server = JSON.parse(text("server.json"));
    assert.equal(server.name, pkg.mcpName);
    assert.equal(server.version, pkg.version);
    assert.equal(server.repository.url, "https://github.com/" + repository);
    assert.equal(server.packages.length, 1);
    const [item] = server.packages;
    assert.equal(item.identifier, packageName);
    assert.equal(item.version, pkg.version);
    assert.equal(item.registryType, "npm");
    assert.deepEqual(item.transport, { type: "stdio" });
    assert.equal(item.environmentVariables.length, 1);
    const [key] = item.environmentVariables;
    assert.equal(key.name, "AVATCADO_API_KEY");
    assert.ok(
      key.isRequired === true &&
        key.isSecret === true &&
        !Object.hasOwn(key, "value") &&
        !Object.hasOwn(key, "default"),
    );
    assert.equal(text("CHANGELOG.md"), notes);
    expected.push("server.json", "CHANGELOG.md");
    for (const name of ["approval", "cli", "config", "demo", "index", "results"]) {
      expected.push("dist/" + name + ".js", "dist/" + name + ".d.ts");
    }
  } else {
    assert.equal(pkg.author.name, "Remco de Jongh");
    assert.equal(pkg.dependencies, undefined);
    assert.deepEqual(pkg.peerDependencies, { "n8n-workflow": "*" });
    assert.ok(pkg.keywords.includes("n8n-community-node-package"));
    const credentials = [
      "dist/credentials/AvatcadoApi.credentials.js",
      "dist/credentials/AvatcadoWebhookApi.credentials.js",
    ];
    const nodes = ["dist/nodes/Avatcado/Avatcado.node.js"];
    assert.deepEqual(pkg.n8n, { n8nNodesApiVersion: 1, strict: true, credentials, nodes });
    expected.push(...credentials, ...nodes, "dist/icons/avatcado.svg");
    for (const name of ["description", "request", "response", "webhook"])
      expected.push("dist/nodes/Avatcado/" + name + ".js");
  }
  assert.deepEqual([...files.keys()].sort(), expected.map((n) => "package/" + n).sort());
  return pkg;
}

class TransientRead extends Error {
  constructor(response) {
    super("Registry propagation has not completed");
    const value = response.headers.get("retry-after");
    if (value === null) this.wait = 0;
    else if (/^\d+$/.test(value)) this.wait = Number(value) * 1000;
    else {
      const date = Date.parse(value);
      assert.equal(new Date(date).toUTCString(), value);
      this.wait = Math.max(0, date - Date.now());
    }
  }
}

async function download(url, request, limit, reconciliation) {
  const timeout = AbortSignal.timeout(20000);
  const res = await request(url, {
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: reconciliation ? AbortSignal.any([timeout, reconciliation]) : timeout,
  });
  assert.ok(!res.redirected && (!res.url || res.url === url));
  if (res.status !== 200) {
    await res.body?.cancel();
    if ((reconciliation && res.status === 404) || res.status === 429 || res.status >= 500)
      throw new TransientRead(res);
    throw Error("Unexpected registry response");
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    length += chunk.length;
    assert.ok(length <= limit);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function releaseState(input, request = fetch, reconciliation) {
  const all = JSON.parse(
    (
      await download(
        registry + "/@avatcado%2fmcp",
        request,
        8 * 1024 * 1024,
        reconciliation,
      )
    ).toString("utf8"),
  );
  assert.equal(all.name, packageName);
  const latest = all["dist-tags"].latest;
  // This direct OIDC path is only for a package already enrolled by its
  // maintainer. A missing project or an unexpected prior version is a hold.
  const placeholder = "0.0.0-stage";
  const versions = Object.keys(all.versions);
  const patch = patchNumber(input.version);
  const predecessor = patch ? "0.1." + (patch - 1) : placeholder;
  assert.ok(
    versions.length > 0 && versions.every((v) => v === placeholder || patchNumber(v) <= patch),
  );
  for (let n = 0; n < patch; n++) {
    const v = "0.1." + n;
    const previous = all.versions[v];
    assert.equal(previous.name, packageName);
    assert.equal(previous.version, v);
    assert.ok(!previous.private && !Object.hasOwn(previous, "deprecated"));
    assert.equal(
      previous.dist.tarball,
      registry + "/" + packageName + "/-/" + baseName + "-" + v + ".tgz",
    );
    assert.match(previous.dist.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/);
    if (n === 0)
      assert.equal(
        previous.dist.integrity,
        "sha512-wd7HUPvVtRCTH+qqQ/0J66LLm9chhWlDYur6UmX1v/qsQOuT9SXwZ9Sut1IMbNfPTFMXS3TudkcXUIffp9wOag==",
      );
  }
  if (versions.includes(placeholder)) {
    assert.equal(all.versions[placeholder].name, packageName);
    assert.equal(all.versions[placeholder].version, placeholder);
  }
  const item = all.versions[input.version];
  if (!item) {
    assert.equal(latest, predecessor);
    return "absent";
  }
  assert.equal(item.name, packageName);
  assert.equal(item.version, input.version);
  assert.ok(!item.private && !Object.hasOwn(item, "deprecated"));
  assert.equal(item.repository.type, "git");
  assert.ok(
    ["https://", "git+https://"].some(
      (prefix) => item.repository.url === prefix + "github.com/" + repository + ".git",
    ),
  );
  assert.equal(
    item.dist.tarball,
    registry + "/" + packageName + "/-/" + baseName + "-" + input.version + ".tgz",
  );
  const body = await download(item.dist.tarball, request, maxSize, reconciliation);
  verifyBytes(input, body);
  assert.equal(
    item.dist.integrity,
    "sha512-" + createHash("sha512").update(body).digest("base64"),
  );
  assert.equal(
    item.dist.attestations.url,
    registry + "/-/npm/v1/attestations/" + escapedName + "@" + input.version,
  );
  assert.equal(
    item.dist.attestations.provenance.predicateType,
    "https://slsa.dev/provenance/v1",
  );
  assert.equal(latest, input.version);
  return "present";
}

// A registry timeout may follow a successful write. Reconcile by reading only.
export async function publish(
  read,
  send,
  delay,
  beforeWrite,
  now = () => performance.now(),
) {
  const initial = await read();
  if (initial === "present") return "already published";
  assert.equal(initial, "absent");
  await beforeWrite();
  let uncertain = false;
  try {
    await send();
  } catch {
    uncertain = true;
  }
  // Registry metadata may appear several minutes before the CDN serves the
  // exact tarball. Only safe public GETs run inside this bounded read phase.
  const budget = 480000;
  const end = now() + budget;
  const deadline = AbortSignal.timeout(budget);
  let wait = 10000;
  for (let i = 0; i < 48 && now() + wait < end; i++) {
    await delay(wait);
    if (now() >= end || deadline.aborted) break;
    wait = 10000;
    try {
      const state = await read(deadline);
      if (state === "present") return uncertain ? "recovered" : "published";
      assert.equal(state, "absent");
    } catch (error) {
      if (error instanceof TransientRead) wait = Math.max(wait, error.wait);
      else if (error.name !== "TimeoutError") throw error;
    }
  }
  throw Error("No matching publication found");
}

async function main(env, action) {
  const input = parseRelease(env);
  const authorizeNow = () => {
    assert.ok(env.GH_TOKEN);
    return authorize(env, async (path) => {
      const response = await fetch(
        "https://api.github.com/repos/" + repository + "/" + path,
        {
          headers: {
            authorization: "Bearer " + env.GH_TOKEN,
            accept: "application/vnd.github+json",
          },
          redirect: "error",
          signal: AbortSignal.timeout(20000),
        },
      );
      assert.equal(response.status, 200);
      return response.json();
    });
  };
  const mode = bootstrapMode(env);
  if (action === "authorize") return authorizeNow();
  const cwd = join(env.RUNNER_TEMP, "npm-release");
  const file = fileFor(input);
  assert.deepEqual(readdirSync(cwd), [file]);
  const path = join(cwd, file);
  const info = lstatSync(path);
  assert.ok(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maxSize);
  const data = readFileSync(path);
  verifyBytes(input, data);
  if (action === "inspect") {
    assert.equal(env.GITHUB_JOB, "verify");
    const notes = readFileSync(join(env.GITHUB_WORKSPACE, "CHANGELOG.md"), "utf8");
    checkPackage(input, data, checkContents(contents(data), notes));
    if (mode) await unclaimed(input);
    else await releaseState(input);
    return;
  }

  if (action === "bootstrap") {
    assert.equal(mode, "sign");
    assert.equal(env.GITHUB_JOB, "publish");
    assert.ok(!env.GH_TOKEN && !env.NODE_AUTH_TOKEN && !env.NPM_TOKEN && !env.GITHUB_TOKEN);
    assert.ok(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
    assert.equal(env.GITHUB_SERVER_URL, "https://github.com");
    const source = reviewedNpm();
    await unclaimed(input);

    const { generateProvenance } = createRequire(import.meta.url)(source);
    const result = await signBytes(input, data, generateProvenance);
    writeFileSync(join(env.RUNNER_TEMP, "npm-release.sigstore"), result, {
      flag: "wx",
      mode: 0o600,
    });

    return;
  }
  assert.equal(mode, "");

  assert.equal(action, "publish");
  assert.equal(env.GITHUB_JOB, "publish");
  assert.ok(env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  assert.ok(!env.NPM_TOKEN && !env.NODE_AUTH_TOKEN && !env.GITHUB_TOKEN);
  // npm only receives its short-lived identity and runner context.
  const cliEnv = { ...env };
  delete cliEnv.GH_TOKEN;
  const [major, minor, patch] = execFileSync("npm", ["--version"], {
    cwd,
    env: cliEnv,
    encoding: "utf8",
  })
    .trim()
    .split(".")
    .map(Number);
  assert.ok(major > 11 || (major === 11 && (minor > 5 || (minor === 5 && patch >= 1))));
  const result = await publish(
    (signal) => releaseState(input, fetch, signal),
    () => {
      execFileSync(
        "npm",
        [
          "publish",
          path,
          "--ignore-scripts",
          "--access=public",
          "--provenance",
          "--registry=" + registry,
          "--fetch-retries=0",
          "--userconfig=/dev/null",
        ],
        { cwd, env: cliEnv, timeout: 120000, stdio: "ignore" },
      );
    },
    sleep,
    authorizeNow,
  );
  console.log(packageName, input.version, result);
}

if (import.meta.main) {
  main(process.env, process.argv[2]).catch(() => {
    console.error(
      "Could not verify the release authorization or the registry result. Check the exact package before retrying.",
    );
    process.exitCode = 1;
  });
}
