import { createApp } from "./app.js";
import { disconnectDatabase, getPrismaClient, isDatabaseConfigured } from "./config/database.js";
import { env, validateProductionEnv } from "./config/env.js";
import { OrderSimulatorService } from "./modules/orders/order-simulator.service.js";
import { logger } from "./utils/logger.js";

validateProductionEnv(env);

const app = createApp();
let simulator: OrderSimulatorService | null = null;

const listenHost = env.NODE_ENV === "production" ? "0.0.0.0" : undefined;
const onListen = () => {
  logger.info("Twiggy Commerce API started", {
    port: env.PORT,
    host: listenHost ?? "default",
    environment: env.NODE_ENV,
    healthUrl: `http://localhost:${env.PORT}/api/health`,
  });

  if (env.NODE_ENV !== "test" && isDatabaseConfigured()) {
    simulator = new OrderSimulatorService(getPrismaClient());
    simulator.start();
  }
};

const server = listenHost
  ? app.listen(env.PORT, listenHost, onListen)
  : app.listen(env.PORT, onListen);

function shutdown(signal: string): void {
  logger.info("Shutdown signal received", { signal });
  simulator?.stop();
  server.close(async (closeError) => {
    if (closeError) {
      logger.error("Error closing HTTP server", { error: closeError.message });
      process.exit(1);
    }
    try {
      await disconnectDatabase();
      logger.info("Shutdown completed cleanly");
      process.exit(0);
    } catch (error) {
      logger.error("Error during database disconnect", {
        error: error instanceof Error ? error.message : "Unknown error",
      });
      process.exit(1);
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
