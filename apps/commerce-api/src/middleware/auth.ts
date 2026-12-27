import type { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../common/app-error.js";
import { verifyAccessToken } from "../modules/auth/token.service.js";

export interface AuthenticatedUserContext {
  userId: string;
  tokenType: "user" | "eval";
}

function extractBearerToken(headerValue: string | undefined): string {
  if (!headerValue) {
    throw new UnauthorizedError("Missing Authorization header");
  }
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  const token = match?.[1]?.trim();
  if (!token) {
    throw new UnauthorizedError("Malformed Authorization bearer token");
  }
  return token;
}

/**
 * Reusable Bearer JWT authentication middleware.
 * Derives authenticated identity exclusively from verified JWT claims.
 * Never logs raw bearer tokens.
 */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  try {
    const token = extractBearerToken(req.header("authorization"));
    const claims = verifyAccessToken(token);
    res.locals.auth = {
      userId: claims.sub,
      tokenType: claims.tokenType,
    } satisfies AuthenticatedUserContext;
    next();
  } catch (error) {
    next(error);
  }
}

export function getAuthContext(res: Response): AuthenticatedUserContext {
  const auth = res.locals.auth as AuthenticatedUserContext | undefined;
  if (!auth?.userId) {
    throw new UnauthorizedError("Authentication required");
  }
  return auth;
}

export function getOptionalAuthContext(res: Response): AuthenticatedUserContext | undefined {
  return res.locals.auth as AuthenticatedUserContext | undefined;
}

/**
 * Optional Bearer JWT middleware for discovery endpoints.
 * - No Authorization header: continues anonymously (`res.locals.auth` undefined).
 * - Authorization header present: strictly verifies JWT (invalid/expired returns 401).
 */
export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  const headerValue = req.header("authorization");
  if (!headerValue) {
    next();
    return;
  }
  requireAuth(req, res, next);
}
