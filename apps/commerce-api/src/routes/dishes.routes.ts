import { Router, type Router as ExpressRouter } from "express";
import {
  dishIdParamSchema,
  searchDishesQuerySchema,
  type SearchDishesQuery,
} from "@twiggy/validation";
import { sendPaginatedSuccess, sendSuccess } from "../common/api-response.js";
import { getPrismaClient } from "../config/database.js";
import { getOptionalAuthContext, optionalAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { DiscoveryService } from "../modules/discovery/discovery.service.js";

function createDiscoveryService(): DiscoveryService {
  return new DiscoveryService(getPrismaClient());
}

export const dishesRouter: ExpressRouter = Router();

dishesRouter.get(
  "/search",
  optionalAuth,
  validateRequest({ query: searchDishesQuerySchema }),
  async (req, res, next) => {
    try {
      const auth = getOptionalAuthContext(res);
      const query = req.query as unknown as SearchDishesQuery;
      const result = await createDiscoveryService().searchDishes(query, auth?.userId);
      sendPaginatedSuccess(res, result.items, result.pagination);
    } catch (error) {
      next(error);
    }
  },
);

dishesRouter.get(
  "/:dishId",
  validateRequest({ params: dishIdParamSchema }),
  async (req, res, next) => {
    try {
      const dishId = req.params.dishId ?? "";
      const detail = await createDiscoveryService().getDishDetail(dishId);
      sendSuccess(res, detail);
    } catch (error) {
      next(error);
    }
  },
);
