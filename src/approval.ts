import { createHash, randomUUID } from "node:crypto";
import { acceptedContent, inputRequired, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

interface Pending {
  fingerprint: string;
  expires: number;
}

const answer = z.strictObject({ approve: z.boolean() });

// Keep one-use approval challenges private to this process. No arguments travel in requestState.
export class Approvals {
  readonly #pending = new Map<string, Pending>();

  verify = (state: string): Pending => {
    const item = this.#pending.get(state);
    this.#pending.delete(state);
    if (!item || item.expires <= Date.now()) throw new Error("Invalid or expired confirmation.");
    return item;
  };

  confirm(name: string, args: unknown, description: string, ctx: ServerContext) {
    const request = ctx.mcpReq;
    const fingerprint = createHash("sha256").update(JSON.stringify([name, args])).digest("hex");
    const pending = request.requestState<Pending>();
    if (pending) {
      return pending.fingerprint === fingerprint && pending.expires > Date.now() &&
        acceptedContent(request.inputResponses, "confirmation", answer)?.approve === true;
    }
    if (request.inputResponses || request.droppedInputResponseKeys?.length) return false;
    const now = Date.now();
    for (const [id, item] of this.#pending) {
      if (item.expires <= now) this.#pending.delete(id);
    }
    if (this.#pending.size >= 128) return false;
    const state = randomUUID();
    this.#pending.set(state, { fingerprint, expires: now + 90_000 });
    return inputRequired({
      requestState: state,
      inputRequests: {
        confirmation: inputRequired.elicit({
          message: description + " Review this tool call in your host before allowing it once.",
          requestedSchema: {
            type: "object",
            properties: { approve: { type: "boolean", title: "Allow this action once", default: false } },
            required: ["approve"],
          },
        }),
      },
    });
  }
}
