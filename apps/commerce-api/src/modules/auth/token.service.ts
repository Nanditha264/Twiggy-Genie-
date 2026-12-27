import jwt, { type SignOptions } from "jsonwebtoken";
import type { AuthTokenClaims } from "@twiggy/shared-types";
import { UnauthorizedError } from "../../common/app-error.js";
import { getJwtExpiresIn, getJwtSecret } from "../../config/env.js";

const JWT_ALGORITHM = "HS256";
const JWT_ISSUER = "twiggy-genie";

export interface IssueTokenOptions {
  userId: string;
  tokenType: "user" | "eval";
  expiresIn?: string;
}

export function issueAccessToken(options: IssueTokenOptions): string {
  const payload: Omit<AuthTokenClaims, "iat" | "exp" | "iss"> = {
    sub: options.userId,
    tokenType: options.tokenType,
  };
  const signOptions: SignOptions = {
    algorithm: JWT_ALGORITHM,
    issuer: JWT_ISSUER,
    expiresIn: (options.expiresIn ?? getJwtExpiresIn()) as SignOptions["expiresIn"],
  };
  return jwt.sign(payload, getJwtSecret(), signOptions);
}

export function verifyAccessToken(token: string): AuthTokenClaims {
  let decoded: unknown;
  try {
    decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: [JWT_ALGORITHM],
      issuer: JWT_ISSUER,
    });
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new UnauthorizedError("Authentication token has expired");
    }
    throw new UnauthorizedError("Invalid authentication token");
  }

  if (
    !decoded ||
    typeof decoded !== "object" ||
    !("sub" in decoded) ||
    typeof decoded.sub !== "string" ||
    decoded.sub.trim().length === 0 ||
    !("tokenType" in decoded) ||
    (decoded.tokenType !== "user" && decoded.tokenType !== "eval")
  ) {
    throw new UnauthorizedError("Invalid authentication token claims");
  }

  return decoded as AuthTokenClaims;
}
