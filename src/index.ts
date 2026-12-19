import { Avatcado, isBatchSuccess } from "@avatcado/node";
import { McpServer, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";
import { Approvals } from "./approval.js";
import { checked, fromEnvironment, type ServerOptions, type WriteTool } from "./config.js";
import {
  type Outcome, asyncBatchSchema, attempt, attemptSchema, batchSchema, canonical, configSchema, deletedSchema,
  deliveriesSchema, delivery, deliverySchema, eoriCheck, eoriSchema, failure, failureSchema, itemFailure, jobSchema,
  project, rate, ratesSchema, requireMatch, trace, vatCheck, vatSchema,
} from "./results.js";

export { writeTools, type ServerOptions, type WriteTool } from "./config.js";

const number = z.string().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9. -]*$/)
  .refine(value => !/^bearer /i.test(value), "Use a registration number without credentials.")
  .describe("Registration number with its country or scheme prefix.");
const common = {
  requestId: trace.optional().describe("Optional non-sensitive trace ID. This is not an idempotency key."),
};
const flags = {
  requesterVatNumber: number.optional().describe("Requester VAT number. Omit to use standard cache and fallback defaults."),
  cache: z.boolean().optional().describe("Allow a cached result. Omit to preserve the account default."),
  fallback: z.boolean().optional().describe("Allow national register fallback. Omit to preserve the account default."),
};
function input<T extends z.ZodRawShape>(fields: T) {
  return z.strictObject({ ...common, ...fields }, { error: "Use only the documented tool fields." });
}
const single = input({ vatNumber: number, ...flags });
const batch = (limit: number) => input({ vatNumbers: z.array(number).min(1).max(limit), ...flags });
const identifier = input({ deliveryId: z.uuid().describe("Delivery ID from the account's delivery history.") });
const empty = input({});

interface Tool<S extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: z.ZodObject<S>;
  success: z.ZodType;
  confirmation?: string;
  run: (args: z.output<z.ZodObject<S>>, signal: AbortSignal) => Promise<Outcome>;
}

/** Build an independent, read-only by default MCP server with a fixed Avatcado API origin. */
export function createAvatcadoServer(options: ServerOptions): McpServer {
  const { apiKey, allowed, webhookUrl, timeoutMs, fetch } = checked(options);
  const api = new Avatcado({
    apiKey, baseUrl: "https://api.avatcado.com", fetch,
    timeout: timeoutMs, totalTimeout: timeoutMs, maxRetries: 0,
  });
  const testKey = /^(?:avat|vtly)_test_/.test(apiKey);
  const vatContext = (args: { cache?: boolean; requesterVatNumber?: string }, mode: "test" | null) =>
    ({ testKey, mode, cache: args.cache ?? !args.requesterVatNumber });
  const approvals = new Approvals();
  const server = new McpServer({ name: "avatcado", title: "Avatcado", version: "0.1.0" }, {
    capabilities: { tools: { listChanged: false } },
    instructions: "Submit only numbers you may share. Simulated or uncertain answers require review. " +
      "Read tools can use account allowances. Every write needs separate human approval.",
    maxToolInputElements: 1100, requestState: { verify: approvals.verify }, logger: {},
  });

  function add<S extends z.ZodRawShape>(tool: Tool<S>) {
    const write = Boolean(tool.confirmation);
    if (write && !allowed.has(tool.name as WriteTool)) return;
    const outputSchema = z.strictObject({ result: z.union([tool.success, failureSchema]) });
    server.registerTool<typeof outputSchema, z.ZodObject<S>>(tool.name, {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      outputSchema,
      annotations: { readOnlyHint: !write, destructiveHint: write, idempotentHint: !write, openWorldHint: true },
    }, async (args: z.output<z.ZodObject<S>>, ctx: ServerContext) => {
      function respond(result: Outcome) {
        const isError = failureSchema.safeParse(result).success;
        const structuredContent = { result };
        return { isError, structuredContent, content: [{ type: "text" as const, text: JSON.stringify(structuredContent) }] };
      }
      try {
        if (ctx.mcpReq.signal.aborted) return respond(failure("aborted", 0, false));
        if (tool.confirmation) {
          const confirmed = approvals.confirm(tool.name, args, tool.confirmation, ctx);
          if (typeof confirmed !== "boolean") return confirmed;
          if (!confirmed) return respond(failure("approval_denied", 0, false));
        }
        const result = await tool.run(args, ctx.mcpReq.signal);
        if (!outputSchema.safeParse({ result }).success) return respond(failure("parse_error", 0, write));
        return respond(result);
      } catch {
        return respond(failure("unknown_error", 0, write));
      }
    });
  }

  add({
    name: "avatcado_validate_vat", title: "Check VAT or GST registration",
    description: "Check one VAT or GST number. Distinguishes fresh answers, review, format errors and outages.",
    inputSchema: single, success: vatSchema,
    run: (args, signal) => project(api.vat.validate({ ...args, signal }), ({ data, meta }) => {
      const { evidence, simulated } = vatCheck(data, meta, args.vatNumber, vatContext(args, meta.mode));
      return { ...evidence, simulated };
    }),
  });
  add({
    name: "avatcado_validate_eori", title: "Check EORI registration",
    description: "Check a customs registration. Missing public trader details do not imply a negative answer.",
    inputSchema: input({ eoriNumber: number, cache: flags.cache }), success: eoriSchema,
    run: (args, signal) => project(api.eori.validate({ ...args, signal }), ({ data, meta }) => {
      const context = { testKey, mode: meta.mode, cache: args.cache };
      return eoriCheck(data, meta, args.eoriNumber, context);
    }),
  });
  add({
    name: "avatcado_validate_vat_batch", title: "Check up to 50 VAT or GST numbers",
    description: "Check 1 to 50 numbers immediately. Inspect each zero-based result index for partial failures.",
    inputSchema: batch(50), success: batchSchema,
    run: (args, signal) => project(api.vat.validateBatch({ ...args, signal }), ({ data, meta }) => {
      requireMatch(data.summary.total === args.vatNumbers.length);
      const context = vatContext(args, meta.mode);
      let simulated = testKey || meta.mode === "test";
      const results = data.results.map((item, index) => {
        const requested = args.vatNumbers[index]!;
        if (!isBatchSuccess(item)) {
          requireMatch(canonical(item.error.vatNumber) === canonical(requested) &&
            canonical(item.meta.vatNumber) === canonical(requested));
          return { index, ...itemFailure(item.error.code) };
        }
        const checked = vatCheck(item.data, item.meta, requested, context);
        simulated ||= checked.simulated;
        return { index, ...checked.evidence };
      });
      const { total, succeeded, failed } = data.summary;
      return { total, succeeded, failed, outcome: failed ? "partial" : "complete", simulated, results };
    }),
  });
  add({
    name: "avatcado_list_vat_rates", title: "List VAT rates",
    description: "List standard and additional rates by country. Rates are percentages.",
    inputSchema: empty, success: ratesSchema,
    run: (args, signal) => project(api.rates.list({ ...args, signal }), ({ data, meta }) => {
      requireMatch(data.length === meta.count && new Set(data.map(row => row.countryCode)).size === data.length);
      return { outcome: "found", rates: data.map(rate), count: meta.count };
    }),
  });
  add({
    name: "avatcado_get_vat_rate", title: "Find VAT rates for one country",
    description: "Find standard and additional VAT rates by two-letter country code.",
    inputSchema: input({ countryCode: z.string().regex(/^[a-zA-Z]{2}$/) }), success: ratesSchema,
    run: ({ countryCode, ...args }, signal) => project(api.rates.get(countryCode.toUpperCase(), { ...args, signal }),
      ({ data }) => {
        requireMatch(data.countryCode === countryCode.toUpperCase());
        return { outcome: "found", rates: [rate(data)], count: 1 };
      }),
  });
  add({
    name: "avatcado_get_webhook", title: "Check webhook status",
    description: "Check whether the account receiver is enabled. Its URL and signing secret remain private.",
    inputSchema: empty, success: configSchema,
    run: (args, signal) => project(api.webhooks.getConfig({ ...args, signal }), ({ data }) =>
      ({ outcome: "configured", enabled: data.enabled, createdAt: data.createdAt })),
  });
  add({
    name: "avatcado_list_deliveries", title: "List webhook deliveries",
    description: "Read a page of delivery summaries. When hasMore is true, use the last ID as the next cursor.",
    inputSchema: input({ cursor: z.uuid().optional(), limit: z.int().min(1).max(50).optional(),
      status: z.enum(["success", "failed"]).optional() }), success: deliveriesSchema,
    run: (args, signal) => project(api.webhooks.listDeliveries({ ...args, signal }), ({ data }) => {
      const rows = data.deliveries;
      const ids = new Set(rows.map(row => row.id.toLowerCase()));
      requireMatch((!data.hasMore || rows.length > 0) && rows.length <= (args.limit ?? 50) &&
        ids.size === rows.length && (!args.cursor || !ids.has(args.cursor.toLowerCase())) &&
        rows.every(row => !args.status || row.success === (args.status === "success")));
      return { outcome: "found", hasMore: data.hasMore, deliveries: rows.map(delivery) };
    }),
  });
  add({
    name: "avatcado_get_delivery", title: "Inspect one webhook delivery",
    description: "Read a single delivery attempt without private headers, URLs, payloads or receiver text.",
    inputSchema: identifier, success: deliverySchema,
    run: ({ deliveryId, ...args }, signal) => project(api.webhooks.getDelivery(deliveryId, { ...args, signal }),
      ({ data }) => {
        requireMatch(data.id.toLowerCase() === deliveryId.toLowerCase());
        return { outcome: "found", ...delivery(data) };
      }),
  });
  add({
    name: "avatcado_submit_vat", title: "Queue one VAT or GST check",
    description: "Submit a background check. Its signed result goes to the configured receiver.",
    confirmation: "Queue one registration check and send its result to the configured receiver?",
    inputSchema: single, success: jobSchema,
    run: (args, signal) => project(api.vat.validateAsync({ ...args, signal }),
      ({ data }) => {
        requireMatch(data.vatNumber === canonical(args.vatNumber));
        return { outcome: data.status, jobId: data.requestId };
      }, true),
  });
  add({
    name: "avatcado_submit_vat_batch", title: "Queue a VAT or GST batch",
    description: "Submit up to 200 numbers on Pro or 1000 on Business. Inspect accepted and rejected counts.",
    confirmation: "Queue the supplied batch and send accepted results to the configured receiver?",
    inputSchema: batch(1000), success: asyncBatchSchema,
    run: (args, signal) => project(api.vat.validateBatchAsync({ ...args, signal }), ({ data }) => {
      requireMatch(data.total === args.vatNumbers.length);
      // The API echoes rejected inputs in order. Match each occurrence only once.
      let offset = 0;
      const rejected = data.rejected.map(entry => {
        while (offset < data.total && args.vatNumbers[offset]!.trim() !== entry.vatNumber) offset++;
        requireMatch(offset < data.total);
        offset++;
        return itemFailure(entry.error.code).code;
      });
      return { outcome: data.status, batchId: data.batchId, total: data.total, accepted: data.accepted, rejected };
    }, true),
  });
  add({
    name: "avatcado_set_webhook", title: "Set the operator-selected receiver",
    description: "Create or replace the account receiver with the fixed operator URL. Omitting enabled turns it on.",
    confirmation: "Replace the account webhook with the operator-selected receiver and apply its enabled setting?",
    inputSchema: input({ enabled: z.boolean().optional() }), success: configSchema,
    run: (args, signal) => project(api.webhooks.setConfig({ ...args, url: webhookUrl!, signal }),
      ({ data }) => {
        requireMatch(data.enabled === (args.enabled ?? true) && data.url === webhookUrl);
        return { outcome: "configured", enabled: data.enabled, createdAt: data.createdAt };
      }, true),
  });
  add({
    name: "avatcado_delete_webhook", title: "Delete the webhook configuration",
    description: "Delete the receiver. Future creation uses a new signing secret.",
    confirmation: "Delete the webhook configuration and stop deliveries?",
    inputSchema: empty, success: deletedSchema,
    run: (args, signal) => project(api.webhooks.deleteConfig({ ...args, signal }), () => ({ outcome: "deleted" }), true),
  });
  add({
    name: "avatcado_test_webhook", title: "Send a webhook test",
    description: "Send a real test event to the configured receiver. Inspect the delivery outcome.",
    confirmation: "Send a real test event to the configured webhook receiver?",
    inputSchema: empty, success: attemptSchema,
    run: (args, signal) => project(api.webhooks.test({ ...args, signal }), ({ data }) => attempt(data), true),
  });
  add({
    name: "avatcado_replay_delivery", title: "Replay a webhook delivery",
    description: "Deliver a previously sent event again. This may repeat processing at the receiver.",
    confirmation: "Replay this delivery? It may repeat downstream work.",
    inputSchema: identifier, success: attemptSchema,
    run: ({ deliveryId, ...args }, signal) => project(api.webhooks.replayDelivery(deliveryId,
      { ...args, signal }), ({ data }) => attempt(data), true),
  });

  return server;
}

/** Read the environment of the server process. Model input never supplies credentials or routing. */
export function createServerFromEnvironment(env: NodeJS.ProcessEnv = process.env): McpServer {
  return createAvatcadoServer(fromEnvironment(env));
}
