import { UnauthorizedError, verifyAccessToken } from "@twiggy/commerce-api";

export interface AuthenticatedMcpContext {
  userId: string;
  tokenType: "user" | "eval";
}

/**
 * Extracts raw Bearer token from an Authorization header without logging it.
 */
export function extractBearerToken(headerValue: string | undefined): string {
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
 * Authenticates an MCP HTTP request using the exact same HS256 JWT verifier
 * as the Twiggy Commerce API. Never stores user identity globally.
 */
export function authenticateMcpRequest(headerValue: string | undefined): AuthenticatedMcpContext {
  const token = extractBearerToken(headerValue);
  const claims = verifyAccessToken(token);
  return {
    userId: claims.sub,
    tokenType: claims.tokenType,
  };
}
