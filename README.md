# Avatcado MCP server

<img src="https://www.avatcado.com/logo-512.png" width="64" height="64" alt="" />

![Node 22, 24 and 26](https://img.shields.io/badge/Node.js-22%20%7C%2024%20%7C%2026-356b46)
![MCP stdio](https://img.shields.io/badge/MCP-stdio-185a7d)
[![MIT](https://img.shields.io/badge/license-MIT-555)](LICENSE)

Check VAT, GST and EORI registrations, compare VAT rates and inspect webhook delivery status from an MCP host. The server runs locally over standard input and output. It exposes eight read-only tools by default. Six optional actions require operator permission and a separate approval prompt for each call.

This guide covers 0.1.1. Until it is published, use the local build for the Spanish AEAT and Danish SKAT source names. These instructions use `@avatcado/mcp` directly. They require no MCP Registry listing. See the [local verification guide](CONTRIBUTING.md) for a source build.

## Try the offline demo

Use Node.js 22.14 or newer on the 22 line, 24 or 26. Install a pinned version in a dedicated directory.

```sh
npm install --save-exact @avatcado/mcp@0.1.0
```

For a local build, use the consumer directory printed by `sh scripts/check.sh artifacts`. From either installation, point an MCP host at the installed CLI. Replace the absolute path with your installation path. Hosts may name the server configuration section differently.

```json
{
  "mcpServers": {
    "avatcado": {
      "command": "node",
      "args": ["/absolute/path/node_modules/@avatcado/mcp/dist/cli.js", "--demo"]
    }
  }
}
```

Restart the host and inspect its tool list. The CLI waits for protocol messages, so a quiet terminal is expected. The demo ignores credentials and write permissions and uses only local synthetic data.

Ask the host to call `avatcado_validate_vat` for each of these examples.

| Synthetic input | Expected outcome |
| --- | --- |
| `DE111111111` | `registered` |
| `DE000000000` | `unregistered` |
| `DE123` | `malformed` |
| `DE999999999` | `unavailable` |
| `AU51824753556` | `registered` |

The demo also supports EORI `NL111111111`, Dutch VAT rates, mixed batches, an empty delivery history and a missing webhook configuration. Other demo numbers are outside the sample set. Use the [standalone example client](examples/offline.mjs) to exercise stdio without a desktop host. In the verified consumer directory, run `node offline.mjs`.

## Connect a test account

Use your host's secure secret settings to provide `AVATCADO_API_KEY` to the server process. Begin with a test key and remove `--demo` from the command. Keep the key out of prompts, tool arguments, checked-in configuration, shell history and command-line flags. Start a new process after changing settings.

Ask your host to submit a tool call like this one.

```json
{
  "name": "avatcado_validate_vat",
  "arguments": { "vatNumber": "DE111111111", "cache": false }
}
```

The response includes `structuredContent.result` and a text representation for clients that display text. A test account returns `outcome: "registered"` and `simulated: true` for this input. The account call contacts Avatcado and can use your allowance. A simulated result provides no evidence of real registration. Use a separate production credential for live checks.

## Choose a tool

Tool arguments use camel case. All tools accept an optional opaque `requestId` for troubleshooting. A trace ID does not deduplicate an operation. Never place secrets or customer data in it.

| Default read tool | Arguments and behavior |
| --- | --- |
| `avatcado_validate_vat` | `vatNumber` for VAT or GST, plus optional VAT flags |
| `avatcado_validate_eori` | `eoriNumber` and optional `cache` |
| `avatcado_validate_vat_batch` | `vatNumbers` array of 1 to 50 entries, plus optional VAT flags. Inspect each zero-based `index` |
| `avatcado_list_vat_rates` | List standard and additional rates as percentages |
| `avatcado_get_vat_rate` | `countryCode` such as `NL` |
| `avatcado_get_webhook` | Check configuration state without returning the endpoint or secret |
| `avatcado_list_deliveries` | Optional `status` of `success` or `failed`, `limit` of 1 to 50 and `cursor`. If `hasMore` is true, use the final delivery ID as the next cursor |
| `avatcado_get_delivery` | `deliveryId` for one account delivery summary |

VAT flags are `requesterVatNumber`, `cache` and `fallback`. Omitting either boolean preserves the API default. A requester normally disables both cache and fallback. Set a flag explicitly to change that behavior. A fallback source may be a national register. The response exposes `hasConsultationNumber` only when applicable and never invents evidence. Use the [Node SDK](https://github.com/avatcado/avatcado-node) directly in your backend when you need the actual consultation number or company details.

## Interpret results safely

| Outcome | Meaning and next step |
| --- | --- |
| `registered` or `unregistered` | A completed answer with fresh source metadata. Inspect `simulated` before using it |
| `review` | Stale, fallback, degraded, unavailable or missing source information. Request review |
| `malformed` | Check syntax and prefix |
| `unavailable` | An outage, timeout, transport failure or unusable response. Leave registration pending |
| `partial` | Inspect every batch item independently. A completed negative counts as a successful lookup |
| `rate_limited` | Use `retryAfterSeconds` and `reset` where supplied |
| `unauthorized` or `forbidden` | Ask the operator to check the credential, plan and test mode |
| `bad_request`, `not_found` or `not_configured` | Check the supplied fields, account and receiver setup |
| `declined` | Approval was declined. No request was sent |
| `uncertain` | The action may have completed. Reconcile with the account before resubmitting |

An unregistered number is a normal result. Operational failures and malformed inputs set `isError`. A missing public company record does not change a registration answer. A decision requires a consistent registry, credential mode and cache status with `stale` explicitly false. A live answer must be uncached. A cached answer needs a valid `cachedAt` timestamp and a request that permits caching. Supplying `requesterVatNumber` turns caching off unless you set `cache: true`. Inspect `source`, `sourceStatus`, `cached`, `cachedAt` and `checkedAt` for context.

Each returned identifier must match the request, including duplicate positions and error rows in a batch. A mismatched response yields `unavailable` for reads or `uncertain` for writes. Keep the original inputs and reconcile the account before repeating a potentially completed action.

## Enable an action deliberately

Use one trusted MCP host and one server process per account. Set `AVATCADO_MCP_WRITES` on the server to a comma-separated list of exact tool names, for example `avatcado_test_webhook,avatcado_replay_delivery`. Unknown entries, duplicates and wildcards fail at startup. Leave it unset to keep all six actions hidden.

| Optional action | Effect |
| --- | --- |
| `avatcado_submit_vat` | Queue a check using `vatNumber` and VAT flags. A `pending` response includes a `jobId` |
| `avatcado_submit_vat_batch` | Queue `vatNumbers` with optional VAT flags. Limits are 200 on Pro and 1000 on Business. Inspect `batchId`, `accepted` and the `rejected` code list |
| `avatcado_set_webhook` | Configure only the HTTPS URL chosen by the operator in `AVATCADO_MCP_WEBHOOK_URL`. Pass `enabled: false` to disable. Omitting `enabled` turns delivery on |
| `avatcado_delete_webhook` | Delete the configuration. Recreating it gives the account a new signing secret |
| `avatcado_test_webhook` | Send a real test event to the configured endpoint |
| `avatcado_replay_delivery` | Replay the specified `deliveryId`. This can repeat downstream processing |

Before enabling a change, verify the account and receiver outside the chat. Each action requires a separate form approval from a trusted host that supports MCP elicitation. The server rejects missing, changed, expired or reused confirmations. Approvals expire after 90 seconds and can be consumed once. The host must show the exact call and wait for an informed human response. Do not enable automatic acceptance. A compromised host can fabricate a response, so retain the smallest practical operator allowlist.

The server never retries an API call. Test keys simulate validation and cannot submit background jobs. Webhook operations can still contact a real receiver. A `failed` delivery result means the attempted callback was unsuccessful. Review the delivery record before deciding whether to replay.

## Server settings

| Environment variable | Purpose |
| --- | --- |
| `AVATCADO_API_KEY` | Required outside the demo. Supply only through the server environment |
| `AVATCADO_MCP_TIMEOUT_MS` | Whole-call budget in milliseconds from 1 to 60000. Defaults to 10000 |
| `AVATCADO_MCP_WRITES` | Exact comma-separated action names. Empty by default |
| `AVATCADO_MCP_WEBHOOK_URL` | Required only when `avatcado_set_webhook` is enabled. Choose a trusted public HTTPS receiver |

All account traffic targets `https://api.avatcado.com`. Alternate API origins are rejected by the CLI. Cancellation reaches the HTTP transport. Closing the server cannot recall an already submitted operation.

The host and model can see the arguments you provide. Share only necessary values with a trusted host. Output omits customer identifiers, company records, consultation numbers, webhook URLs, raw receiver text, payloads, signatures and signing secrets. The [receiver example](examples/receiver.mjs) verifies original bytes in your own HTTP service and demonstrates deduplication using a signed job or batch identity. The MCP server opens no HTTP port and accepts no inbound webhook secrets.

## Embed and test

Import `createAvatcadoServer` to supply server-side options or `createServerFromEnvironment` for the same configuration as the CLI. An application can inject a scoped `fetch` function for offline tests. That function receives authentication headers, so use only a trusted transport. The [test harness](tests/harness.mjs) pairs the server with an official MCP client in memory. The [stdio tests](tests/protocol.test.mjs) exercise discovery and challenge replay protection using the current protocol.

See the [API documentation](https://docs.avatcado.com), [MCP tools specification](https://modelcontextprotocol.io/specification/latest/server/tools), [contribution guide](CONTRIBUTING.md), [security policy](SECURITY.md) and [changelog](CHANGELOG.md). Licensed under [MIT](LICENSE).
