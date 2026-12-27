import { Router, type Router as ExpressRouter } from "express";
import { loginRequestSchema, registerRequestSchema } from "@twiggy/validation";
import { sendSuccess } from "../common/api-response.js";
import { getPrismaClient } from "../config/database.js";
import { getAuthContext, requireAuth } from "../middleware/auth.js";
import { authLoginRateLimit, authRegisterRateLimit } from "../middleware/rate-limit.js";
import { validateRequest } from "../middleware/validate.js";
import { AuthService } from "../modules/auth/auth.service.js";
import { UserRepository } from "../repositories/user.repository.js";

function createAuthService(): AuthService {
  return new AuthService(new UserRepository(getPrismaClient()));
}

export const authRouter: ExpressRouter = Router();

authRouter.post(
  "/register",
  authRegisterRateLimit,
  validateRequest({ body: registerRequestSchema }),
  async (req, res, next) => {
    try {
      const session = await createAuthService().register(req.body);
      sendSuccess(res, session, 201);
    } catch (error) {
      next(error);
    }
  },
);

authRouter.post(
  "/login",
  authLoginRateLimit,
  validateRequest({ body: loginRequestSchema }),
  async (req, res, next) => {
    try {
      const session = await createAuthService().login(req.body);
      sendSuccess(res, session, 200);
    } catch (error) {
      next(error);
    }
  },
);

authRouter.get("/me", requireAuth, async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const user = await createAuthService().getCurrentUser(auth.userId);
    sendSuccess(res, { user }, 200);
  } catch (error) {
    next(error);
  }
});

/**
 * Stateless JWT logout: instructs the client to discard its bearer token.
 * No server-side token revocation list is maintained in Phase 3.
 */
authRouter.post("/logout", requireAuth, (_req, res) => {
  sendSuccess(
    res,
    {
      loggedOut: true,
      tokenRevocation: "stateless",
      message: "Discard the bearer token on the client to complete logout.",
    },
    200,
  );
});
