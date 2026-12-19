#!/usr/bin/env node
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createAvatcadoServer, createServerFromEnvironment } from "./index.js";
import { demoFetch } from "./demo.js";

function start() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    process.stderr.write("Run avatcado-mcp [--demo]\nUse --demo for offline data or set AVATCADO_API_KEY on the server.\n");
    return;
  }
  const offline = args.length === 1 && args[0] === "--demo";
  if (args.length && !offline) throw new Error("Unexpected command line option.");
  const server = offline
    ? createAvatcadoServer({ apiKey: "avat_test_offline_demo", fetch: demoFetch })
    : createServerFromEnvironment();

  // stdout belongs to MCP. Never print raw errors, tool arguments, URLs or upstream data.
  const handle = serveStdio(() => server, {
    onerror: () => { process.stderr.write("Avatcado MCP protocol error.\n"); },
  });
  const close = () => {
    void handle.close().catch(() => { process.exitCode = 1; });
  };
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}

try {
  start();
} catch {
  process.stderr.write("Avatcado MCP could not start. Check server settings or run with --demo.\n");
  process.exitCode = 1;
}
