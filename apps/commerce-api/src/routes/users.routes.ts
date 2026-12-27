import { Router, type Router as ExpressRouter } from "express";
import {
  addAllergensRequestSchema,
  allergenParamSchema,
  updatePreferencesRequestSchema,
  updateProfileRequestSchema,
} from "@twiggy/validation";
import { sendSuccess } from "../common/api-response.js";
import { getPrismaClient } from "../config/database.js";
import { getAuthContext, requireAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { UserProfileService } from "../modules/users/user-profile.service.js";
import { UserRepository } from "../repositories/user.repository.js";

function createUserProfileService(): UserProfileService {
  return new UserProfileService(new UserRepository(getPrismaClient()));
}

export const usersRouter: ExpressRouter = Router();

usersRouter.use(requireAuth);

usersRouter.get("/me", async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const user = await createUserProfileService().getProfile(auth.userId);
    sendSuccess(res, { user }, 200);
  } catch (error) {
    next(error);
  }
});

usersRouter.patch(
  "/me",
  validateRequest({ body: updateProfileRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const user = await createUserProfileService().updateProfile(auth.userId, req.body);
      sendSuccess(res, { user }, 200);
    } catch (error) {
      next(error);
    }
  },
);

usersRouter.put(
  "/me/preferences",
  validateRequest({ body: updatePreferencesRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const user = await createUserProfileService().replacePreferences(auth.userId, req.body);
      sendSuccess(res, { user }, 200);
    } catch (error) {
      next(error);
    }
  },
);

usersRouter.post(
  "/me/allergens",
  validateRequest({ body: addAllergensRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const user = await createUserProfileService().addAllergens(auth.userId, req.body.allergens);
      sendSuccess(res, { user }, 200);
    } catch (error) {
      next(error);
    }
  },
);

usersRouter.delete(
  "/me/allergens/:allergen",
  validateRequest({ params: allergenParamSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const allergen = req.params.allergen ?? "";
      const user = await createUserProfileService().removeAllergen(auth.userId, allergen);
      sendSuccess(res, { user }, 200);
    } catch (error) {
      next(error);
    }
  },
);
