import { pathToFileURL } from "node:url";
import { disconnectDatabase } from "@twiggy/commerce-api";
import { loadMcpEnv, validateMcpProductionEnv } from "./config/env.js";
import { createMcpApp } from "./transport/index.js";

export { createMcpApp } from "./transport/index.js";
export { createMcpServer, PLANNED_MCP_TOOLS } from "./tools/index.js";

const isDirectExecution =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  const env = loadMcpEnv();
  validateMcpProductionEnv(env);
  const app = createMcpApp({ env });

  const server = app.listen(env.MCP_PORT, env.MCP_HOST, () => {
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        service: "mcp-server",
        message: "Twiggy MCP Server started",
        meta: {
          transport: "streamable-http",
          endpoint: `http://${env.MCP_HOST}:${env.MCP_PORT}${env.MCP_PATH}`,
          healthUrl: `http://${env.MCP_HOST}:${env.MCP_PORT}/health`,
        },
      }),
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        service: "mcp-server",
        message: "Shutdown signal received",
        meta: { signal },
      }),
    );
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.();
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.closeIdleConnections?.();
    server.close(async () => {
      clearTimeout(forceTimer);
      await disconnectDatabase();
      process.exit(0);
    });
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}
