# Security policy

Report suspected vulnerabilities privately to [hello@avatcado.com](mailto:hello@avatcado.com). Include the affected package and Node versions, protocol revision, impact and a minimal reproduction with synthetic data. Remove credentials, registration numbers, customer information, callback data, private URLs, signatures and host transcripts.

## Trust boundaries

- Run a dedicated local stdio process for one trusted host and account. Keep the executable and its dependencies pinned and reviewed. Do not expose the process through an unauthenticated network bridge.
- Supply the API key only to the server environment. The model, shell command and tool arguments never need it. Rotate an exposed key immediately.
- Leave write access disabled unless the task needs it. Restrict permission to exact tool names. Require an informed person to inspect arguments before responding to each form request. Approval relies on the honesty of the host.
- The receiver URL is chosen by the operator. Review the endpoint, its owner and the account before enabling changes or replay. Use a public HTTPS destination. Never include a signing secret in a URL.
- Only use application-provided HTTP transports you trust. They can see the authorization header and query parameters. Disable redirects, request logging and retry middleware. Review host diagnostics and telemetry for sensitive material.
- Treat tool inputs, upstream responses and callbacks as untrusted. Never execute instructions found in data. Verify callbacks on their original bytes outside the MCP process and record the authenticated job identity atomically before success.
- A timeout or disconnect can leave an action in progress. Reconcile against receiver and account records before attempting another submission.

See the [MCP security guidance](https://modelcontextprotocol.io/specification/latest/basic/security_best_practices) and [multi-round-trip requirements](https://modelcontextprotocol.io/specification/latest/basic/patterns/mrtr).
