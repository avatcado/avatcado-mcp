import { isIP } from "node:net";
import type { FetchTransport } from "@avatcado/node";

/** Side effects that an operator can make available for individual, human-approved calls. */
export const writeTools = [
  "avatcado_submit_vat", "avatcado_submit_vat_batch", "avatcado_set_webhook",
  "avatcado_delete_webhook", "avatcado_test_webhook", "avatcado_replay_delivery",
] as const;

export type WriteTool = typeof writeTools[number];

export interface ServerOptions {
  /** Server-side credential. Never pass this as a tool argument. */
  apiKey: string;
  /** Empty by default. Each enabled write also needs an MCP host confirmation. */
  writes?: readonly WriteTool[];
  /** A fixed, operator-selected HTTPS receiver used only by avatcado_set_webhook. */
  webhookUrl?: string;
  /** Total budget per Avatcado call, from 1 to 60000 milliseconds. Defaults to 10000. */
  timeoutMs?: number;
  /** Application-provided transport, primarily for offline tests. Never exposed to MCP clients. */
  fetch?: FetchTransport;
}

function fail(setting: string): never {
  throw new Error("Check the server's " + setting + " setting.");
}

export function checked(options: ServerOptions) {
  const fields = new Set(["apiKey", "writes", "webhookUrl", "timeoutMs", "fetch"]);
  if (!options || Object.keys(options).some(name => !fields.has(name))) fail("configuration");
  const { apiKey, writes = [], webhookUrl, timeoutMs = 10_000, fetch } = options;
  if (typeof apiKey !== "string" || apiKey.length > 512 || !/^(?:avat|vtly)_(?:live|test)_[a-zA-Z0-9_-]+$/.test(apiKey))
    fail("AVATCADO_API_KEY");
  if (fetch !== undefined && typeof fetch !== "function") fail("transport");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000)
    fail("AVATCADO_MCP_TIMEOUT_MS");
  if (!Array.isArray(writes) || writes.some(name => !writeTools.includes(name)) ||
      new Set(writes).size !== writes.length) fail("AVATCADO_MCP_WRITES");
  const allowed = new Set<WriteTool>(writes);
  if (allowed.has("avatcado_set_webhook")) {
    if (!webhookUrl || typeof webhookUrl !== "string" || !URL.canParse(webhookUrl))
      fail("AVATCADO_MCP_WEBHOOK_URL");
    const url = new URL(webhookUrl);
    const host = url.hostname;
    if (url.protocol !== "https:" || !/^https:\/\/[^/@?#]+(?:[/?]|$)/.test(webhookUrl) || url.username || url.password ||
        !host.includes(".") || host.startsWith(".") || host.endsWith(".") || host.includes("..") ||
        host.endsWith(".localhost") || host.endsWith(".local") || isIP(host) ||
        host.includes(":") || /[\s\\#\x00-\x1f\x7f]/.test(webhookUrl)) fail("AVATCADO_MCP_WEBHOOK_URL");
  } else if (webhookUrl !== undefined) fail("AVATCADO_MCP_WEBHOOK_URL");
  return { apiKey, allowed, webhookUrl, timeoutMs, fetch };
}

export function fromEnvironment(env: NodeJS.ProcessEnv): ServerOptions {
  if (env.AVATCADO_BASE_URL || env.AVATCADO_MCP_BASE_URL) fail("API origin");
  const permission = env.AVATCADO_MCP_WRITES;
  const duration = env.AVATCADO_MCP_TIMEOUT_MS;
  if (duration !== undefined && !/^[1-9][0-9]*$/.test(duration)) fail("AVATCADO_MCP_TIMEOUT_MS");
  return {
    apiKey: env.AVATCADO_API_KEY ?? "",
    writes: permission ? permission.split(",").map(item => item.trim()) as WriteTool[] : [],
    webhookUrl: env.AVATCADO_MCP_WEBHOOK_URL,
    timeoutMs: duration ? Number(duration) : undefined,
  };
}
