import type {
  AvatcadoError, AvatcadoResult, EoriValidationData, ValidationResultMeta,
  VatRate, VatValidationData, WebhookAttempt, WebhookDeliverySummary,
} from "@avatcado/node";
import { z } from "zod";

export const trace = z.string().regex(/^[a-zA-Z0-9._:-]{1,100}$/)
  .refine(text => !/(?:avat_|vtly_|whsec_|bearer|signature|[A-Z]{2}\d{7,})/i.test(text),
    "Use an opaque trace ID without credentials or customer identifiers.");

const id = z.uuid();
const stamp = z.iso.datetime({ offset: true });
const code = z.enum([
  "unauthorized", "forbidden", "key_revoked", "tier_insufficient", "key_limit_reached",
  "invalid_vat_format", "invalid_eori_format", "invalid_json", "validation_error", "missing_parameter",
  "upstream_unavailable", "upstream_member_state_unavailable", "rate_limit_exceeded", "burst_limit_exceeded",
  "not_found", "webhook_not_configured", "internal_error", "timeout", "aborted", "network_error",
  "parse_error", "redirect_error", "batch_too_large", "unknown_error", "approval_denied",
]);
const status = z.enum([
  "malformed", "bad_request", "unavailable", "unauthorized", "forbidden", "rate_limited",
  "not_found", "not_configured", "uncertain", "cancelled", "declined",
]);
const guidance: Record<z.infer<typeof status>, string> = {
  malformed: "Check the number and country prefix.",
  bad_request: "Check the request fields and plan limits.",
  unavailable: "Verification is unavailable. Leave the registration pending.",
  unauthorized: "Ask the operator to check the server credential.",
  forbidden: "Check the account permissions, test mode and plan.",
  rate_limited: "Wait for the allowance to reset before checking again.",
  not_found: "No matching resource was found for this account.",
  not_configured: "Ask the operator to configure a receiver first.",
  uncertain: "The action may have completed. Reconcile with the account before resubmitting.",
  cancelled: "The check was cancelled.",
  declined: "The action was not approved. No request was sent.",
};

function known<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const failureSchema = z.strictObject({
  outcome: status,
  code,
  message: z.string(),
  requestId: trace.nullable(),
  retryAfterSeconds: z.number().nonnegative().nullable(),
  reset: stamp.nullable(),
});

export function classify(raw: string, http: number, write = false): z.infer<typeof status> {
  if (write && (http < 400 || http >= 500 || http === 408 || (http === 429 &&
      raw !== "burst_limit_exceeded" && raw !== "rate_limit_exceeded"))) return "uncertain";
  if (http === 422 && ["invalid_vat_format", "invalid_eori_format"].includes(raw)) return "malformed";
  if (http === 400 && raw === "webhook_not_configured") return "not_configured";
  if (http === 0 && raw === "aborted") return "cancelled";
  if (http === 401) return "unauthorized";
  if (http === 403) return "forbidden";
  if (http === 404) return "not_found";
  if (http === 429) return "rate_limited";
  if (http === 400 || http === 422) return "bad_request";
  return "unavailable";
}

export function failure(raw: string, http: number, write: boolean, error?: AvatcadoError) {
  const outcome = raw === "approval_denied" && !error ? "declined" : classify(raw, http, write);
  return {
    outcome, code: known(code, raw) ?? "unknown_error", message: guidance[outcome],
    requestId: known(trace, error?.requestId),
    retryAfterSeconds: error?.rateLimit?.retryAfter ?? null,
    reset: known(stamp, error?.rateLimit?.reset),
  };
}

export interface Outcome {
  outcome: string;
  [field: string]: unknown;
}

export const metadata = { requestId: trace.nullable() };

export async function project<T extends { meta: { requestId: string } }>(
  operation: Promise<AvatcadoResult<T>>, map: (data: T) => Outcome, write = false,
): Promise<Outcome> {
  const reply = await operation;
  if (reply.error) return failure(reply.error.code, reply.error.statusCode, write, reply.error);
  const requestId = known(trace, reply.data.meta.requestId);
  try {
    return { ...map(reply.data), requestId };
  } catch {
    return { ...failure("parse_error", 0, write), requestId };
  }
}

const registry = z.enum([
  "vies", "hmrc", "bfs", "brreg", "abr", "ec_eos", "test",
  "aeat", "anaf", "ares", "dgfip", "fssr", "furs", "kbo", "porezna", "prh", "rik", "skat", "vid",
]);
const freshness = z.enum(["live", "cached", "unavailable", "degraded", "fallback"]);
const countryCode = z.string().regex(/^[A-Z]{2}$/);
const registration = {
  outcome: z.enum(["registered", "unregistered", "review"]),
  countryCode, source: registry.nullable(), sourceStatus: freshness.nullable(),
  stale: z.boolean().nullable(), cached: z.boolean().nullable(), cachedAt: stamp.nullable(),
  checkedAt: stamp, companyAvailable: z.boolean(),
};
const vat = { ...registration, hasConsultationNumber: z.boolean() };
export const vatSchema = z.strictObject({ ...metadata, ...vat, simulated: z.boolean() });
export const eoriSchema = z.strictObject({ ...metadata, ...registration, simulated: z.boolean() });
export const batchSchema = z.strictObject({
  ...metadata, outcome: z.enum(["complete", "partial"]), simulated: z.boolean(),
  total: z.int().nonnegative(), succeeded: z.int().nonnegative(), failed: z.int().nonnegative(),
  results: z.array(z.union([
    z.strictObject({ index: z.int().nonnegative(), ...vat }),
    z.strictObject({ index: z.int().nonnegative(), outcome: status, code }),
  ])),
});

// Compare the canonical forms accepted by Avatcado without changing the submitted input.
export function canonical(raw: string, eori = false) {
  const clean = raw.toUpperCase().replace(/[\s.-]/g, "");
  if (eori) return clean.replace(/^EL(?=\d)/, "GR");
  return clean.replace(/(?:MWST|TVA|IVA|MVA)$/, "")
    .replace(/^(?:CHE|LI)(?=\d)/, "CH").replace(/^ABN(?=\d)/, "AU");
}

const european = new Set("AT BE BG CY CZ DE DK EE ES FI FR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK XI".split(" "));

function primary(country: string, eori: boolean) {
  if (country === "GB") return "hmrc";
  if (eori) return european.has(country) || country === "GR" ? "ec_eos" : undefined;
  if (european.has(country) || country === "EL") return "vies";
  if (country === "CH" || country === "LI") return "bfs";
  if (country === "NO") return "brreg";
  if (country === "AU") return "abr";
}

export function requireMatch(matches: boolean): asserts matches {
  if (!matches) throw new Error("Unexpected Avatcado response.");
}

type Context = { testKey: boolean; mode: "test" | null; cache?: boolean };

function check(item: VatValidationData | EoriValidationData, meta: ValidationResultMeta,
  requested: string, returned: string, context: Context, eori: boolean) {
  const expected = canonical(requested, eori);
  requireMatch(expected === returned && item.countryCode === expected.slice(0, 2));
  const simulated = context.testKey || context.mode === "test" || meta.source === "test";
  const provider = primary(item.countryCode, eori);
  const consistent = simulated ? context.testKey && context.mode === "test" && meta.source === "test"
    : provider !== undefined && provider === meta.source;
  const fresh = consistent && meta.stale === false && (
    (meta.sourceStatus === "live" && meta.cached === false && meta.cachedAt === null) ||
    (meta.sourceStatus === "cached" && meta.cached === true && !simulated && context.cache !== false &&
      stamp.safeParse(meta.cachedAt).success));
  return { simulated, evidence: {
    outcome: !fresh ? "review" : item.valid ? "registered" : "unregistered",
    countryCode: item.countryCode,
    source: known(registry, meta.source), sourceStatus: known(freshness, meta.sourceStatus),
    cached: meta.cached, cachedAt: known(stamp, meta.cachedAt), stale: meta.stale,
    checkedAt: item.requestedAt, companyAvailable: item.company !== null,
  } };
}

export function eoriCheck(item: EoriValidationData, meta: ValidationResultMeta, requested: string, context: Context) {
  const { simulated, evidence } = check(item, meta, requested, item.eoriNumber, context, true);
  return { ...evidence, simulated };
}

export function vatCheck(item: VatValidationData, meta: ValidationResultMeta, requested: string, context: Context) {
  const { simulated, evidence } = check(item, meta, requested, item.vatNumber, context, false);
  return { simulated, evidence: { ...evidence, hasConsultationNumber: Boolean(item.consultationNumber) } };
}

export function itemFailure(raw: string) {
  const safe = known(code, raw) ?? "unknown_error";
  return { code: safe, outcome: classify(safe, safe === "invalid_vat_format" ? 422 : 503) };
}

export const jobSchema = z.strictObject({ ...metadata, outcome: z.literal("pending"), jobId: id });
export const asyncBatchSchema = z.strictObject({
  ...metadata, outcome: z.enum(["pending", "completed"]), batchId: id.nullable(),
  total: z.int().nonnegative(), accepted: z.int().nonnegative(), rejected: z.array(code),
});
const rateType = z.enum(["reduced", "super_reduced", "zero", "parking", "other"]);
const rateSchema = z.strictObject({
  countryCode, currency: z.string().regex(/^[A-Z]{3}$/), standardRate: z.number().nonnegative(),
  otherRates: z.array(z.strictObject({ type: rateType, rate: z.number().nonnegative() })), updatedAt: stamp,
});
export const ratesSchema = z.strictObject({
  ...metadata, outcome: z.literal("found"), rates: z.array(rateSchema), count: z.int().nonnegative(),
});
export function rate(data: VatRate) {
  return {
    countryCode: data.countryCode, currency: data.currency, standardRate: data.standardRate,
    otherRates: data.otherRates.map(other => ({ type: known(rateType, other.type) ?? "other", rate: other.rate })),
    updatedAt: data.updatedAt,
  };
}

export const configSchema = z.strictObject({
  ...metadata, outcome: z.literal("configured"), enabled: z.boolean(), createdAt: stamp,
});
export const deletedSchema = z.strictObject({ ...metadata, outcome: z.literal("deleted") });
export const attemptSchema = z.strictObject({
  ...metadata, outcome: z.enum(["delivered", "failed"]), statusCode: z.int().nullable(), durationMs: z.number(),
});
function successful(status: number | null) {
  return status !== null && status >= 200 && status < 300;
}
export function attempt(data: WebhookAttempt) {
  requireMatch(data.success === successful(data.statusCode));
  return { outcome: data.success ? "delivered" : "failed", statusCode: data.statusCode, durationMs: data.durationMs };
}

const event = z.enum(["test", "validation.completed", "validation.failed", "batch.completed", "unknown"]);
const deliveryFields = {
  id, eventType: event, success: z.boolean(), responseStatus: z.int().nullable(),
  durationMs: z.number().nullable(), attemptNumber: z.int().positive(), createdAt: stamp,
};
export const deliverySchema = z.strictObject({ ...metadata, outcome: z.literal("found"), ...deliveryFields });
export const deliveriesSchema = z.strictObject({
  ...metadata, outcome: z.literal("found"), hasMore: z.boolean(),
  deliveries: z.array(z.strictObject(deliveryFields)),
});
export function delivery(data: WebhookDeliverySummary) {
  requireMatch(data.success === successful(data.responseStatus));
  return {
    id: data.id, eventType: known(event, data.eventType) ?? "unknown", success: data.success,
    responseStatus: data.responseStatus, durationMs: data.durationMs,
    attemptNumber: data.attemptNumber, createdAt: data.createdAt,
  };
}
