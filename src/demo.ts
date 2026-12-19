import type { FetchTransport } from "@avatcado/node";

// A closed transport used exclusively by the demo. No network fallback is available.
const timestamp = "2026-01-15T12:00:00.000Z";
const meta = { request_id: "offline-demo", mode: "test", request_duration_ms: 0 };
const source = { source: "test", source_status: "live", cached: false, stale: false };
const rates = {
  country_code: "NL", country_name: "Netherlands", currency: "EUR", standard_rate: 21,
  other_rates: [{ type: "reduced", rate: 9 }], updated_at: timestamp,
};

function error(code: string) {
  return { code, message: "Synthetic response." };
}

function check(value: string) {
  if (value === "DE999999999") return { error: { ...error("upstream_unavailable"), vat_number: value } };
  if (!["DE111111111", "DE000000000", "AU51824753556"].includes(value))
    return { error: { ...error("invalid_vat_format"), vat_number: value } };
  return {
    data: { valid: value !== "DE000000000", vat_number: value, country_code: value.slice(0, 2),
      requested_at: timestamp, company: null },
    meta: source,
  };
}

export const demoFetch: FetchTransport = async (target, init) => {
  const url = new URL(target);
  const success = (data: unknown, extra = {}) => Response.json({ data, meta: { ...meta, ...extra } });
  const failure = (status: number, code: string) => Response.json({ error: error(code), meta }, { status });
  switch (url.pathname) {
    case "/v1/validate": {
      const row = check(url.searchParams.get("vat_number") ?? "");
      if (row.error) return failure(row.error.code === "invalid_vat_format" ? 422 : 503, row.error.code);
      return success(row.data, source);
    }
    case "/v1/eori/validate":
      if (url.searchParams.get("eori_number") !== "NL111111111") return failure(422, "invalid_eori_format");
      return success({ valid: true, eori_number: "NL111111111", country_code: "NL",
        requested_at: timestamp, company: null }, source);
    case "/v1/validate/batch": {
      const values: string[] = JSON.parse(String(init.body)).vat_numbers;
      const results = values.map(check);
      const failed = results.filter(row => row.error).length;
      return success({ results, summary: { total: results.length, succeeded: results.length - failed, failed } });
    }
    case "/v1/rates": return success([rates], { count: 1 });
    case "/v1/rates/NL": return success(rates);
    case "/v1/webhooks/deliveries": return success({ deliveries: [], has_more: false });
    default: return failure(404, "not_found");
  }
};
