import { Router, type Router as ExpressRouter } from "express";
import { evalTokenRequestSchema } from "@twiggy/validation";
import { getPrismaClient } from "../config/database.js";
import { evalTokenRateLimit } from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate.js";
import { AuthService } from "../modules/auth/auth.service.js";
import { UserRepository } from "../repositories/user.repository.js";

function createAuthService(): AuthService {
  return new AuthService(new UserRepository(getPrismaClient()));
}

export const evalRouter: ExpressRouter = Router();

/**
 * Required assignment evaluation token endpoint.
 * Intentionally returns the exact top-level shape `{ "token": "..." }`
 * (not wrapped in the standard API envelope) per TWIGGY_GENIE_APPLICATION_PLAN.txt Section 7.
 */
evalRouter.post(
  "/token",
  evalTokenRateLimit,
  validateRequest({ body: evalTokenRequestSchema }),
  async (req, res, next) => {
    try {
      const result = await createAuthService().issueEvaluationToken(req.body);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  },
);
