import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError } from "../common/app-error.js";
import { sendError } from "../common/api-response.js";
import { env } from "../config/env.js";
import { logger } from "../utils/logger.js";
import { sanitizeLogPath } from "./request-logger.js";

interface BodyParserError extends Error {
  status?: number;
  type?: string;
  body?: unknown;
}

function redactErrorText(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/(postgres(?:ql)?:\/\/)[^@\s]+@/gi, "$1[REDACTED]@");
}

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): Response {
  const requestId = typeof res.locals.requestId === "string" ? res.locals.requestId : undefined;
  const safePath = sanitizeLogPath(req.originalUrl);

  if (err instanceof AppError) {
    logger.warn("Handled application error", {
      requestId,
      code: err.code,
      statusCode: err.statusCode,
      path: safePath,
    });
    return sendError(res, err.statusCode, err.code, err.message, err.details);
  }

  if (err instanceof ZodError) {
    return sendError(
      res,
      400,
      "VALIDATION_ERROR",
      "Request validation failed",
      err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }

  const bodyErr = err as BodyParserError | null;
  const errStatus = bodyErr?.status;
  const errType = bodyErr?.type;
  if (err instanceof SyntaxError && errStatus === 400 && bodyErr && "body" in bodyErr) {
    return sendError(res, 400, "INVALID_JSON", "Malformed JSON request body");
  }
  if (errType === "entity.too.large" || errStatus === 413) {
    return sendError(res, 413, "PAYLOAD_TOO_LARGE", "Request body exceeds maximum allowed size");
  }

  logger.error("Unhandled server error", {
    requestId,
    method: req.method,
    path: safePath,
    error: err instanceof Error ? redactErrorText(err.message) : "Unknown error",
    ...(env.NODE_ENV === "development" && err instanceof Error ? { stack: err.stack } : {}),
  });

  return sendError(res, 500, "INTERNAL_SERVER_ERROR", "An unexpected error occurred");
}
