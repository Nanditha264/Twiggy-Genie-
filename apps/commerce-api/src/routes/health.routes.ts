import { Router, type Router as ExpressRouter } from "express";
import type { HealthCheckData } from "@twiggy/shared-types";
import { sendSuccess } from "../common/api-response.js";
import { isDatabaseConfigured } from "../config/database.js";
import { env } from "../config/env.js";

export const healthRouter: ExpressRouter = Router();

healthRouter.get("/", (_req, res) => {
  const payload: HealthCheckData = {
    status: "ok",
    service: "twiggy-commerce-api",
    version: "0.1.0",
    environment: env.NODE_ENV,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    database: {
      configured: isDatabaseConfigured(),
      status: "not_checked",
    },
  };
  sendSuccess(res, payload);
});
