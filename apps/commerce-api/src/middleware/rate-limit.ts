import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";
import { sendError } from "../common/api-response.js";

function createLimiter(windowMs: number, max: number, label: string): RequestHandler {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => process.env.NODE_ENV === "test",
    handler: (_req, res) => {
      sendError(res, 429, "RATE_LIMITED", `Too many ${label} requests. Please try again shortly.`);
    },
  });
}

// Public auth / evaluation token limiters (sized generously for automated eval runs).
export const authRegisterRateLimit: RequestHandler = createLimiter(15 * 60_000, 30, "registration");
export const authLoginRateLimit: RequestHandler = createLimiter(15 * 60_000, 50, "login");
export const evalTokenRateLimit: RequestHandler = createLimiter(60_000, 60, "evaluation token");

// Authenticated AI agent limiters (protect paid Gemini API calls & DB conversation writes).
export const agentConversationCreateRateLimit: RequestHandler = createLimiter(
  60_000,
  60,
  "conversation creation",
);
export const agentMessageRateLimit: RequestHandler = createLimiter(60_000, 40, "agent message");
