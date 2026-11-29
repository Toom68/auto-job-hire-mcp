#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, manager } from "./server.js";
import { getConfig } from "./config.js";

const server = createServer();
await server.connect(new StdioServerTransport());
console.error(`auto-job-hire MCP running (mode: ${getConfig().mode}, home: ${getConfig().home})`);

const shutdown = async () => {
  await manager.closeAll().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);
