import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  authorize,
  grant,
  parseRelease,
  unclaimed,
  signBytes,
  checkPackage,
  checkContents,
  checkCopy,
  releaseState,
  publish,
} from "./npm.mjs";

const sha = (digit) => digit.repeat(40);
const git = "avatcado/avatcado-mcp";
const repo = { id: 1503269439, full_name: git, owner: { id: 295582348 } };
const head = sha("a"),
  base = sha("b"),
  tested = sha("c"),
  tree = sha("d"),
  commit = sha("e");
const bytes = Buffer.from("tested package");
const digest = createHash("sha256").update(bytes).digest("hex");
const input = {
  version: "0.1.0",
  commit,
  pr: "6",
  run: "37",
  artifact: "99",
  digest,
};
const when = "2026-12-19T13:00:00Z";
const now = Date.parse(when) + 30_000;
const env = {
  GITHUB_REPOSITORY: git,
  GITHUB_REPOSITORY_ID: "1503269439",
  GITHUB_REPOSITORY_OWNER_ID: "295582348",
  GITHUB_REF: "refs/heads/main",
  GITHUB_SHA: commit,
  GITHUB_WORKFLOW_SHA: commit,
  GITHUB_REF_PROTECTED: "true",
  GITHUB_ACTOR_ID: "371108637",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_WORKFLOW_REF: git + "/.github/workflows/publish.yml@refs/heads/main",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  RELEASE_ACTOR_ID: "371108637",
  RELEASE_APPROVER_ID: "371061741",
  RELEASE_ENABLED: "true",
  RELEASE_INPUTS: JSON.stringify(input),
};
const filename = "avatcado-mcp-0.1.0.tgz";
const statuses = [
  {
    context: "Avatcado release / npm",
    creator: { id: 371061741 },
    description: "npm " + grant(input),
    state: "success",
    created_at: when,
  },
];
function metadata() {
  return structuredClone({
    "commits/main": {
      sha: commit,
      parents: [{ sha: base }],
      commit: { tree: { sha: tree } },
    },
    "pulls/6": {
      merged: true,
      merge_commit_sha: commit,
      number: 6,
      base: { ref: "main", repo },
      head: { sha: head, repo },
    },
    "actions/runs/37": {
      id: 37,
      run_attempt: 1,
      event: "pull_request",
      repository: repo,
      head_repository: repo,
      path: ".github/workflows/ci.yml",
      head_sha: head,
      status: "completed",
      conclusion: "success",
    },
    "actions/artifacts/99": {
      id: 99,
      name: "candidate-" + tested + "-" + digest + "-" + filename,
      expired: false,
      size_in_bytes: 1000,
      digest: "sha256:" + "a".repeat(64),
      workflow_run: {
        id: 37,
        head_sha: head,
        repository_id: repo.id,
        head_repository_id: repo.id,
      },
    },
    ["git/commits/" + tested]: {
      sha: tested,
      tree: { sha: tree },
      parents: [{ sha: base }, { sha: head }],
    },
    ["commits/" + commit + "/statuses?per_page=100"]: statuses,
  });
}
test("a dispatch is inert unless explicitly enabled for a trusted main workflow and automation actor", () => {
  assert.deepEqual(parseRelease(env), input);
  for (const key of Object.keys(env)) {
    assert.throws(() => parseRelease({ ...env, [key]: "" }), key);
  }
  for (const patch of [
    { GITHUB_ACTOR_ID: "502" },
    { GITHUB_RUN_ATTEMPT: "2" },
    { GITHUB_REF: "refs/tags/main" },
    { GITHUB_SHA: head },
    { GITHUB_EVENT_NAME: "pull_request_target" },
    { GITHUB_REPOSITORY_ID: "1184445077" },
  ]) {
    assert.throws(() => parseRelease({ ...env, ...patch }));
  }
  for (const patch of [
    { version: "01.1.1" },
    { version: "1.2.3-beta" },
    { version: "9.0.0;echo" },
    { version: "latest" },
    { pr: "0" },
    { artifact: "../../" },
    { digest: sha("a") },
    { commit: head },
    { run: "1e1" },
    { extra: "command" },
  ]) {
    assert.throws(() =>
      parseRelease({
        ...env,
        RELEASE_INPUTS: JSON.stringify({ ...input, ...patch }),
      }),
    );
  }
});
test("the approved tarball comes from the merged PR, matches the tested tree and needs a fresh grant", async () => {
  const check = (data, at = now) => authorize(env, async (path) => data[path], at);
  const valid = await check(metadata());
  assert.equal(valid.filename, filename);
  assert.equal(valid.digest, digest);
  const key = "commits/" + commit + "/statuses?per_page=100";
  for (const change of [
    (m) => (m["commits/main"].sha = head),
    (m) => (m["commits/main"].commit.tree.sha = base),
    (m) => (m["pulls/6"].merged = false),
    (m) => (m["pulls/6"].head.sha = base),
    (m) => (m["pulls/6"].merge_commit_sha = base),
    (m) => m["pulls/6"].base.repo.id++,
    (m) => (m["actions/runs/37"].status = "queued"),
    (m) => (m["actions/runs/37"].conclusion = "skipped"),
    (m) => (m["actions/runs/37"].path = "bad.yml"),
    (m) => m["actions/runs/37"].run_attempt++,
    (m) => (m["actions/artifacts/99"].expired = true),
    (m) => m["actions/artifacts/99"].workflow_run.id++,
    (m) => (m["actions/artifacts/99"].name += ".exe"),
    (m) => (m["actions/artifacts/99"].size_in_bytes = 999999999),
    (m) => m["git/commits/" + tested].parents.pop(),
    (m) => m[key][0].creator.id++,
    (m) => (m[key][0].state = "failure"),
    (m) => (m[key][0].description = "npm " + grant({ ...input, digest: "f".repeat(64) })),
    (m) => m[key].unshift({ ...m[key][0], state: "failure" }),
    (m) =>
      m[key].unshift({
        ...m[key][0],
        context: "AVATCADO ReLEASE / npm",
        state: "failure",
      }),
    (m) => (m[key][0].created_at = "invalid"),
  ]) {
    const altered = metadata();
    change(altered);
    await assert.rejects(check(altered), String(change));
  }
  await assert.rejects(check(metadata(), now + 3600000));
  await assert.rejects(check(metadata(), now - 3600000));
});
test("the package name, destination, repository and reviewed bytes are fixed", () => {
  const pkg = {
    name: "@avatcado/mcp",
    version: "0.1.0",
    repository: { type: "git", url: "https://github.com/" + git + ".git" },
    publishConfig: { access: "public" },
  };
  checkPackage(input, bytes, pkg);
  assert.throws(() => checkPackage(input, Buffer.from("different"), pkg));
  for (const patch of [
    { name: "other" },
    { version: "0.9.0" },
    { private: true },
    { repository: { url: "https://example.test/" } },
    { publishConfig: { registry: "https://example.test/", access: "public" } },
  ]) {
    assert.throws(() => checkPackage(input, bytes, { ...pkg, ...patch }));
  }
});
const tarball = "https://registry.npmjs.org/@avatcado/mcp/-/mcp-0.1.0.tgz";
const document = (latest = "0.0.0-stage", exists = false) => ({
  name: "@avatcado/mcp",
  "dist-tags": { latest },
  versions: exists
    ? {
        "0.1.0": {
          name: "@avatcado/mcp",
          version: "0.1.0",
          repository: { type: "git", url: "https://github.com/" + git + ".git" },
          dist: {
            tarball,
            integrity: "sha512-" + createHash("sha512").update(bytes).digest("base64"),
            attestations: {
              url: "https://registry.npmjs.org/-/npm/v1/attestations/@avatcado%2fmcp@0.1.0",
              provenance: { predicateType: "https://slsa.dev/provenance/v1" },
            },
          },
        },
      }
    : { "0.0.0-stage": { name: "@avatcado/mcp", version: "0.0.0-stage" } },
});
const registry =
  (doc, blob = bytes) =>
  async (url, options) => {
    assert.equal(options.redirect, "error");
    assert.ok(!options.headers?.authorization);
    if (url === tarball) return new Response(blob);
    assert.equal(url, "https://registry.npmjs.org/@avatcado%2fmcp");
    return Response.json(doc);
  };
test("an unreadable registry, a downgrade, a moved tarball or an occupied version with different bytes stops publishing", async () => {
  assert.equal(await releaseState(input, registry(document())), "absent");
  assert.equal(await releaseState(input, registry(document("0.1.0", true))), "present");
  await assert.rejects(
    releaseState(input, registry(document("0.1.0", true), Buffer.from("wrong"))),
  );
  await assert.rejects(releaseState(input, registry(document("1.0.0"))));
  await assert.rejects(releaseState(input, registry(document("0.1.0"))));
  await assert.rejects(
    releaseState(input, async () => new Response(null, { status: 503 })),
  );
  const altered = document("0.1.0", true);
  altered.versions["0.1.0"].dist.tarball = "https://example.test/malicious.tgz";
  await assert.rejects(releaseState(input, registry(altered)));
});
test("a lost response after a successful write recovers without a duplicate or an automatic retry", async () => {
  let writes = 0,
    exists = false;
  const read = async () => (exists ? "present" : "absent");
  const send = () => {
    writes++;
    exists = true;
    throw Error("connection lost");
  };
  assert.equal(
    await publish(
      read,
      send,
      async () => {},
      async () => {},
    ),
    "recovered",
  );
  assert.equal(
    await publish(
      read,
      send,
      async () => {},
      async () => {},
    ),
    "already published",
  );
  assert.equal(writes, 1);
  await assert.rejects(
    publish(
      async () => "absent",
      async () => {
        writes++;
      },
      async () => {},
      async () => {},
    ),
  );
  assert.equal(writes, 2);
});
test("publish permission stays out of PR jobs and no lifecycle hook can run", () => {
  const yml = readFileSync(new URL("../workflows/publish.yml", import.meta.url), "utf8");
  assert.match(yml, /workflow_dispatch:/);
  assert.doesNotMatch(yml, /pull_request|secrets\.|npm ci|npm install|npm run|npm_token/i);
  assert.equal(yml.match(/id-token: write/g)?.length, 1);
  assert.match(yml, /environment: npm/);
  assert.match(yml, /digest-mismatch: error/);
  for (const line of yml.split("\n").filter((l) => l.includes("- uses:")))
    assert.match(line, /@[a-f0-9]{40}\b/);
});

test("the test and release jobs all have the publisher and its tested workflow in sparse checkouts", () => {
  for (const [name, count] of [
    ["publish", 2],
    ["test-publisher", 1],
  ]) {
    const yaml = readFileSync(
      new URL("../workflows/" + name + ".yml", import.meta.url),
      "utf8",
    );
    assert.equal(yaml.split("/.github/release/").length - 1, count);
    assert.equal(yaml.split("/.github/workflows/test-publisher.yml").length - 1, count);
    assert.equal(yaml.split("/.github/workflows/publish.yml").length - 1, count);
  }
});

test("recheck approval after registry lookup and before the only permitted write", async () => {
  const events = [];
  await assert.rejects(
    publish(
      async () => {
        events.push("read");
        return "absent";
      },
      async () => events.push("publish"),
      async () => {},
      async () => {
        events.push("approval");
        throw Error("expired");
      },
    ),
  );
  assert.deepEqual(events, ["read", "approval"]);
});
test("transient read failures after a lost response never cause a duplicate write", async () => {
  let writes = 0,
    reads = 0;
  const read = async () => {
    reads++;
    if (reads === 1) return "absent";
    if (reads === 2) throw new DOMException("timeout", "TimeoutError");
    if (reads === 3)
      return releaseState(input, async () => new Response(null, { status: 503 }));
    return "present";
  };
  const result = await publish(
    read,
    () => {
      writes++;
      throw Error("lost response");
    },
    async () => {},
    async () => {},
  );
  assert.equal(result, "recovered");
  assert.equal(writes, 1);
  assert.equal(reads, 4);
});

test("only post-submit metadata and archive 404s converge, with no second upload", async () => {
  for (const failedURL of [tarball, "https://registry.npmjs.org/@avatcado%2fmcp"]) {
    let calls = 0,
      writes = 0,
      elapsed = 0;
    const ready = registry(document(input.version, true));
    const get = async (url, options) => {
      assert.equal(options.cache, "no-store");
      assert.equal(options.redirect, "error");
      if (url === failedURL && calls++ < 36) return new Response(null, { status: 404 });
      return ready(url, options);
    };
    const read = (signal) => (writes ? releaseState(input, get, signal) : "absent");
    const delay = async (ms) => {
      elapsed += ms;
    };
    const send = async () => {
      writes++;
      throw Error("ambiguous response");
    };
    const plan = () =>
      publish(
        read,
        send,
        delay,
        async () => {},
        () => elapsed,
      );
    await assert.rejects(
      publish(
        (signal) => releaseState(input, get, signal),
        send,
        delay,
        async () => {},
      ),
    );
    assert.equal(writes, 0);
    calls = 0;
    assert.equal(await plan(), "recovered");
    assert.equal(writes, 1);
    assert.ok(elapsed > 180000 && elapsed < 480000);
    assert.equal(await plan(), "already published");
    assert.equal(writes, 1);
  }
});

test("post-submit reads honor Retry-After or stop and never repeat an upload", async () => {
  for (const [retry, expected] of [
    ["91", 3],
    ["900", 2],
    ["garbage", 2],
  ]) {
    let elapsed = 0,
      writes = 0,
      reads = 0;
    const read = (signal) => {
      reads++;
      if (reads === 1) return "absent";
      if (reads === 2)
        return releaseState(
          input,
          async () =>
            new Response(null, { status: 429, headers: { "retry-after": retry } }),
          signal,
        );
      return "present";
    };
    const result = publish(
      read,
      () => {
        writes++;
      },
      async (ms) => {
        elapsed += ms;
      },
      async () => {},
      () => elapsed,
    );
    if (expected === 3) {
      assert.equal(await result, "published");
      assert.ok(elapsed >= 91000);
    } else await assert.rejects(result);
    assert.equal(writes, 1);
    assert.equal(reads, expected);
  }
});

test("post-submit conflict stops immediately and all-missing reads have a hard deadline", async () => {
  for (const conflict of [true, false]) {
    let elapsed = 0,
      reads = 0,
      writes = 0;
    const read = (signal) => {
      reads++;
      if (reads === 1) return "absent";
      if (conflict)
        return releaseState(
          input,
          registry(document(input.version, true), Buffer.from("other")),
          signal,
        );
      return releaseState(input, async () => new Response(null, { status: 404 }), signal);
    };
    await assert.rejects(
      publish(
        read,
        () => {
          writes++;
        },
        async (ms) => {
          elapsed += ms;
        },
        async () => {},
        () => elapsed,
      ),
    );
    assert.equal(writes, 1);
    assert.ok(elapsed <= 480000);
    if (conflict) assert.equal(reads, 2);
    else assert.ok(elapsed >= 460000 && reads <= 65);
  }
});

test("workflow SHA, ref, same repository, artifact origin and exact status spelling all bind the release", async () => {
  for (const patch of [
    { GITHUB_REF_PROTECTED: "false" },
    { GITHUB_WORKFLOW_SHA: head },
    { GITHUB_ACTOR_ID: "1", RELEASE_ACTOR_ID: "1" },
    { RELEASE_APPROVER_ID: "2" },
  ])
    assert.throws(() => parseRelease({ ...env, ...patch }));
  for (const change of [
    (m) => m["pulls/6"].head.repo.id++,
    (m) => m["actions/runs/37"].head_repository.id++,
    (m) => m["actions/artifacts/99"].workflow_run.head_repository_id++,
    (m) =>
      (m["commits/" + commit + "/statuses?per_page=100"][0].context =
        "AVATCADO RELEASE / NPM"),
    (m) => m["commits/main"].parents.push({ sha: tested }),
  ]) {
    const m = metadata();
    change(m);
    await assert.rejects(authorize(env, async (path) => m[path], now));
  }
});

test("an unclaimed package, another publisher or incorrect release integrity cannot trigger an upload", async () => {
  let sends = 0;
  const attempt = (request) =>
    publish(
      (signal) => releaseState(input, request, signal),
      () => sends++,
      async () => {},
      async () => {},
    );
  await assert.rejects(attempt(async () => new Response(null, { status: 404 })));
  for (const change of [
    (item) => (item.dist.integrity = "sha512-other"),
    (item) => (item.repository.url += ".invalid"),
    (item) => (item.dist.attestations.url += ".invalid"),
    (item) => (item.deprecated = "disabled"),
    (item) => (item.private = true),
  ]) {
    const doc = document(input.version, true);
    change(doc.versions[input.version]);
    await assert.rejects(attempt(registry(doc)));
  }
  for (const change of [
    (doc) => (doc.versions = {}),
    (doc) => (doc.versions["0.0.1"] = {}),
    (doc) => (doc.versions["0.0.0-stage"].name = "other"),
  ]) {
    const doc = document();
    change(doc);
    await assert.rejects(attempt(registry(doc)));
  }
  assert.equal(sends, 0);
});

test("unreleased README text, duplicate paths and absent release records stop the package review", () => {
  const text = "Install @avatcado/mcp. A batch can be pending.";
  const notes = "# Changelog\n\n## Unreleased\n\n## 0.1.0\n\nInitial release.\n";
  checkCopy(text, notes);
  for (const stale of [
    "source candidate",
    "The npm package is unpublished",
    "After publication",
    "npm package and MCP Registry listing are pending",
    "release pending",
    "unreleased",
  ]) {
    assert.throws(() => checkCopy(text + " " + stale, notes));
    assert.throws(() => checkCopy(text, notes + stale));
  }
  for (const bad of [
    notes.replace("Unreleased", "Unreleased\n\n- New feature"),
    notes.replace("0.1.0", "0.1.1"),
    notes.split("Initial")[0],
    notes.replace("## Unreleased\n\n", ""),
  ])
    assert.throws(() => checkCopy(text, bad));
  assert.throws(() =>
    checkContents([
      ["package/README.md", Buffer.from(text)],
      ["package/README.md", Buffer.from(text)],
    ]),
  );
  assert.throws(() =>
    checkContents([
      ["package/README.md", Buffer.from(text)],
      ["package/.npmrc", Buffer.from("invalid")],
    ]),
  );
});

test("bootstrap approvals cannot be replayed as a direct release or on another project", async () => {
  const mode = "sign";
  const selected = { ...env, AVATCADO_NPM_BOOTSTRAP: mode, GITHUB_RUN_ID: "119" };
  const prefix =
    "refs/avatcado/releases/" +
    createHash("sha256")
      .update(git + "@" + input.version)
      .digest("hex") +
    "/";
  const refs = "git/matching-refs/" + prefix.slice(5);
  const recordKey = "commits/" + commit + "/statuses?per_page=100";
  const runs =
    "actions/workflows/publish.yml/runs?event=workflow_dispatch&branch=main&head_sha=" +
    commit +
    "&per_page=100";
  const build = () => {
    const data = metadata();
    const [item] = data[recordKey];
    item.creator = { id: 371061741, login: "avatcado-sdk-reporter[bot]", type: "Bot" };
    item.context = "Avatcado release / npm-" + mode;
    item.description = "npm-" + mode + " " + grant(input, mode);
    item.id = 39;
    item.url = "https://api.github.com/repos/" + git + "/statuses/" + commit;
    data[refs] = [{ ref: prefix + "39", object: { type: "commit", sha: commit } }];
    data[runs] = {
      total_count: 1,
      workflow_runs: [
        {
          id: 119,
          run_attempt: 1,
          event: "workflow_dispatch",
          actor: { id: 371108637 },
          triggering_actor: { id: 371108637 },
          head_sha: commit,
          head_branch: "main",
          repository: repo,
          head_repository: repo,
          path: ".github/workflows/publish.yml",
        },
      ],
    };
    data["actions/runs/37"].workflow_id = 460383504;
    return data;
  };
  const call = (state, data) => authorize(state, async (path) => data[path], now);
  await call(selected, build());
  await assert.rejects(call(selected, metadata()));
  await assert.rejects(call(env, build()));
  assert.notEqual(grant(input, mode), grant(input));
  for (const bad of ["direct", "stage", mode.toUpperCase(), " "])
    await assert.rejects(call({ ...selected, AVATCADO_NPM_BOOTSTRAP: bad }, build()));
  for (const mutate of [
    (x) => (x[refs][0].object.sha = head),
    (x) => x[refs].push(x[refs][0]),
    (x) => x[runs].total_count++,
    (x) => x[runs].workflow_runs[0].triggering_actor.id++,
    (x) => x["actions/runs/37"].workflow_id++,
    (x) => (x[recordKey][0].creator.login = "other"),
    (x) => x[recordKey].push(x[recordKey][0]),
    (x) => x[recordKey][0].id++,
  ]) {
    const data = build();
    mutate(data);
    await assert.rejects(call(selected, data));
  }
});

test("bootstrap requires an unclaimed package and exact release across two independent reads", async () => {
  const absent = async (url, o) => {
    assert.equal(o.method, "GET");
    assert.equal(o.credentials, "omit");
    assert.equal(o.redirect, "error");
    return new Response(null, { status: 404 });
  };
  await unclaimed(input, absent);
  for (const status of [200, 403, 429, 503]) {
    await assert.rejects(
      unclaimed(
        input,
        async (url) =>
          new Response(null, { status: url.endsWith("/" + input.version) ? status : 404 }),
      ),
    );
    await assert.rejects(
      unclaimed(
        input,
        async (url) =>
          new Response(null, { status: url.endsWith("/" + input.version) ? 404 : status }),
      ),
    );
  }
});

test("only the approved bootstrap action runs in the protected job", () => {
  const text = readFileSync(new URL("../workflows/publish.yml", import.meta.url), "utf8");
  assert.match(text, /if: env\.AVATCADO_NPM_BOOTSTRAP == ''/);
  assert.equal(text.match(/secrets\./g)?.length ?? 0, 0);
  assert.equal(text.match(/npm stage publish/g)?.length ?? 0, 0);
  assert.equal(text.match(/actions\/upload-artifact@/g)?.length ?? 0, 1 - 0);
});

test("sign exactly one approved archive and bind the SLSA bundle to the protected workflow", async () => {
  const good = {
    subject: null,
    predicateType: "https://slsa.dev/provenance/v1",
    predicate: {
      buildDefinition: {
        externalParameters: {
          workflow: {
            repository: "https://github.com/" + git,
            path: ".github/workflows/publish.yml",
            ref: "refs/heads/main",
          },
        },
        resolvedDependencies: [{ digest: { gitCommit: commit } }],
      },
    },
  };
  let called = 0;
  const exercise = (change) => async (entries) => {
    called++;
    assert.deepEqual(entries, [
      {
        name: "pkg:npm/%40avatcado/mcp@0.1.0",
        digest: { sha512: createHash("sha512").update(bytes).digest("hex") },
      },
    ]);
    const statement = structuredClone({ ...good, subject: entries });
    change(statement);
    return {
      verificationMaterial: { certificate: { rawBytes: "fixture" }, tlogEntries: [{}] },
      dsseEnvelope: {
        payloadType: "application/vnd.in-toto+json",
        payload: Buffer.from(JSON.stringify(statement)).toString("base64"),
      },
    };
  };
  const invoke = exercise(() => {});
  await assert.rejects(signBytes(input, Buffer.from("other"), invoke));
  assert.equal(called, 0);
  assert.ok(JSON.parse(await signBytes(input, bytes, invoke)).dsseEnvelope);
  assert.equal(called, 1);
  for (const change of [
    (x) => (x.subject[0].name = "other"),
    (x) => (x.subject[0].digest.sha512 = "1".repeat(128)),
    (x) => (x.predicate.buildDefinition.resolvedDependencies[0].digest.gitCommit = head),
    (x) =>
      (x.predicate.buildDefinition.externalParameters.workflow.ref = "refs/heads/another"),
  ])
    await assert.rejects(signBytes(input, bytes, exercise(change)));
});

test("patches require an uninterrupted release history and never use bootstrap signing", async () => {
  const patch = { ...input, version: "0.1.1" };
  const args = { ...env, RELEASE_INPUTS: JSON.stringify(patch) };
  assert.deepEqual(parseRelease(args), patch);
  assert.throws(() => parseRelease({ ...args, AVATCADO_NPM_BOOTSTRAP: "sign" }));
  for (const version of ["0.1.01", "0.1.1-beta", "0.2.0", "1.0.0"])
    assert.throws(() =>
      parseRelease({ ...args, RELEASE_INPUTS: JSON.stringify({ ...patch, version }) }),
    );
  const prior = document("0.1.0", true);
  prior.versions["0.1.0"].dist.integrity =
    "sha512-wd7HUPvVtRCTH+qqQ/0J66LLm9chhWlDYur6UmX1v/qsQOuT9SXwZ9Sut1IMbNfPTFMXS3TudkcXUIffp9wOag==";
  assert.equal(await releaseState(patch, registry(prior)), "absent");
  await assert.rejects(releaseState(patch, registry(document("0.1.0", true))));
  await assert.rejects(releaseState(patch, registry(document())));
  await assert.rejects(releaseState({ ...patch, version: "0.1.2" }, registry(prior)));
  const live = structuredClone(prior);
  live["dist-tags"].latest = patch.version;
  const item = document("0.1.0", true).versions["0.1.0"];
  item.version = patch.version;
  item.dist.tarball = tarball.replace("0.1.0", "0.1.1");
  item.dist.attestations.url = item.dist.attestations.url.replace("0.1.0", "0.1.1");
  live.versions[patch.version] = item;
  const fetchPatch = (url, options) =>
    url === item.dist.tarball ? new Response(bytes) : registry(live)(url, options);
  assert.equal(await releaseState(patch, fetchPatch), "present");
  live["dist-tags"].latest = "0.1.0";
  await assert.rejects(releaseState(patch, fetchPatch));
  live.versions["0.1.2"] = item;
  await assert.rejects(releaseState(patch, fetchPatch));
});
test("patch notes must start with the actual package version and include its prior release", () => {
  const notes =
    "# Changelog\n\n## Unreleased\n\n## 0.1.1\n\nSupport national fallback.\n\n## 0.1.0\n\nInitial release.\n";
  checkCopy("@avatcado/mcp", notes, "0.1.1");
  assert.throws(() => checkCopy("@avatcado/mcp", notes, "0.1.2"));
  assert.throws(() =>
    checkCopy("@avatcado/mcp", notes.replace("Support national fallback.", ""), "0.1.1"),
  );
  assert.throws(() => checkCopy("@avatcado/mcp", notes.replace("0.1.0", "0.1.2"), "0.1.1"));
});
