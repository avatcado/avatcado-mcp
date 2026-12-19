// Compile against installed declarations only.
import { createAvatcadoServer, createServerFromEnvironment, writeTools,
  type ServerOptions, type WriteTool } from "@avatcado/mcp";

const operation: WriteTool = "avatcado_test_webhook";
const settings: ServerOptions = {
  apiKey: "avat_test_sdk_fixture",
  writes: [operation],
  timeoutMs: 2000,
  fetch: async (_url, init) => {
    init.signal?.throwIfAborted();
    return Response.json({});
  },
};
const server = createAvatcadoServer(settings);
void server.close();
void createServerFromEnvironment({ AVATCADO_API_KEY: settings.apiKey });
const names: readonly WriteTool[] = writeTools;
void names;
// @ts-expect-error The model cannot select an alternate API origin.
createAvatcadoServer({ apiKey: settings.apiKey, baseUrl: "https://example.test" });
// @ts-expect-error Blanket write permission is not supported.
createAvatcadoServer({ apiKey: settings.apiKey, writes: ["*"] });
