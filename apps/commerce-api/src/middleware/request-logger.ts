import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { logger } from "../utils/logger.js";

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Redacts potential secrets/tokens from logged URL paths.
 */
export function sanitizeLogPath(rawUrl: string): string {
  return rawUrl
    .replace(
      /([?&](?:token|jwt|secret|apiKey|api_key|password|authorization)=)[^&]*/gi,
      "$1[REDACTED]",
    )
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const incomingId = req.header("x-request-id")?.trim();
  const requestId =
    incomingId && SAFE_REQUEST_ID_REGEX.test(incomingId) ? incomingId : crypto.randomUUID();
  res.locals.requestId = requestId;
  res.setHeader("x-request-id", requestId);

  const startedAt = process.hrtime.bigint();

  res.on("finish", () => {
    const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    logger.info("HTTP request completed", {
      requestId,
      method: req.method,
      path: sanitizeLogPath(req.originalUrl),
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 100) / 100,
    });
  });

  next();
}
