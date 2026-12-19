// Run this in the HTTP receiver outside MCP. Keep signing secrets and callbacks out of prompts.
import { verifyWebhook, webhookEventKey } from "@avatcado/node";

export async function receive({ rawBody, headers, signingSecret, inbox }) {
  const { data: event, error } = verifyWebhook({ body: rawBody, headers, secret: signingSecret });
  if (error) return 400;
  const identity = webhookEventKey(event);
  // Persist the signed identity and work together under a unique account-scoped key.
  if (identity) await inbox.acceptOnce(identity, event);
  return 204;
}
