# Contributing

Use a supported Node.js 22, 24 or 26 release, npm, Git, tar and a POSIX shell. Keep input data synthetic. Start with a failing test and run the complete verification before opening a change.

## Verify the candidate before the SDK release

Select one reviewed SDK source. With a local npm archive, set both its absolute path and the SHA-256 digest recorded by its verification job.

```sh
export AVATCADO_NODE_TARBALL=/absolute/path/to/avatcado-node-0.10.0.tgz
export AVATCADO_NODE_SHA256=replace_with_the_reviewed_lowercase_digest
sh scripts/check.sh artifacts
```

Alternatively, set only `AVATCADO_NODE_REVISION` to a reviewed, 40-character lowercase public commit from [avatcado/avatcado-node](https://github.com/avatcado/avatcado-node). The script checks out exactly that commit in a temporary directory, verifies its identity and builds the client. Never use a branch name, short hash or floating tag. Supply a destination that does not exist.

The runtime dependency admits `@avatcado/node` 0.10.x. Verification currently requires version 0.10.0 with no runtime dependencies. A previous version, a prerelease or a newer patch fails until the maintainer explicitly reviews the change. Before promotion, verify the approved 0.10.0 package is available from npm and repeat the installed checks with that exact archive. A local build cannot establish registry availability or staging compatibility.

The prerelease verification script uses `scripts/dependencies.lock.json` to pin third-party packages independently of that reviewed SDK input. After changing external dependencies, run `node scripts/lock.mjs` to regenerate it, inspect the integrity records and rerun the matrix. On a machine with a populated npm cache, use the local SDK archive and set `npm_config_offline=true` to require a completely offline run.

## What verification covers

The script builds TypeScript in a temporary project and runs the official SDK client against stdio and in-memory transports. Tests check argument validation, 53 shared request and response pairs, all five authenticated callbacks and their mutations, one-use approval, timeouts, redaction and safe handling of malformed data. The test runner refuses missing suites, skipped tests, duplicate names and incomplete contract coverage.

The package check inspects npm contents, metadata and registry configuration. It resolves both reviewed archives against the locked public dependencies and installs them in a fresh consumer offline. It checks both tarball digests, rejects duplicate SDK installations, compiles strict TypeScript against installed declarations, launches the executable, runs the example client and repeats the contract checks. The output directory receives one verified npm archive only after these checks pass.

The final line identifies the temporary consumer directory. Keep its parent directory while using that install. Run `node offline.mjs` there or point your MCP host to `node_modules/@avatcado/mcp/dist/cli.js` with `--demo`. Remove the temporary verification directory when finished.

## Optional isolated broker

From a verified consumer directory, run `node consumer.mjs --gateway` only when a local contract broker is available. Set `AVATCADO_BASE_URL` for that consumer process to `http://127.0.0.1:PORT`. It requires the complete corpus of 53 concurrent requests and `GET /__sdk/callbacks`. Only synthetic credentials are used. Missing or non-loopback origins fail. This check is separate from the installed CLI, which always uses the fixed Avatcado origin outside demo mode.

## Development after SDK publication

Run `npm install --ignore-scripts`, then `npm run check`. Use `npm run verify:package -- artifacts` with the reviewed SDK input for the full acceptance check. Add contract cases when API behavior changes. Update tool descriptions, output schemas and the README together. Treat an expanded write allowlist, new permission, exposed customer field or changed external destination as a security-sensitive change.

## Release policy

The 0.1 line supports Node 22.14+, 24 and 26 with `@avatcado/node` 0.10.x and the official MCP TypeScript SDK 2.x. Keep patch changes backward compatible. Explain breaking changes in the changelog and supply migration guidance before a new minor release.

Public CI takes only the reviewed SDK commit as a repository variable. It uses read-only repository permissions and retains a verified Node 24 archive named with the server commit, digest and package filename. Wait for every supported runtime to pass. A separate protected promotion must verify the exact archive against staging, check package and namespace ownership, review release notes and check the real SDK version before publication. Use trusted npm publishing and provenance where available. Never rebuild a reviewed artifact during promotion.

Verify a fresh installation from npm after publication. Only then validate [server.json](server.json) against the [MCP Registry schema](https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json) and follow the [official listing process](https://modelcontextprotocol.io/registry/quickstart). Package availability, listing submission and listing visibility are separate checks. Stop on a failed verification. For a faulty published version, deprecate it, restore a known-good distribution tag when appropriate and release a reviewed correction. Never overwrite an existing version.
