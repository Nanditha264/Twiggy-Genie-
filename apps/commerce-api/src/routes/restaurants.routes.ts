import { Router, type Router as ExpressRouter } from "express";
import {
  listRestaurantsQuerySchema,
  restaurantIdParamSchema,
  restaurantMenuQuerySchema,
  searchRestaurantsQuerySchema,
  type ListRestaurantsQuery,
  type RestaurantMenuQuery,
  type SearchRestaurantsQuery,
} from "@twiggy/validation";
import { sendPaginatedSuccess, sendSuccess } from "../common/api-response.js";
import { getPrismaClient } from "../config/database.js";
import {
  getAuthContext,
  getOptionalAuthContext,
  optionalAuth,
  requireAuth,
} from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { DiscoveryService } from "../modules/discovery/discovery.service.js";

function createDiscoveryService(): DiscoveryService {
  return new DiscoveryService(getPrismaClient());
}

export const restaurantsRouter: ExpressRouter = Router();

restaurantsRouter.get(
  "/",
  optionalAuth,
  validateRequest({ query: listRestaurantsQuerySchema }),
  async (req, res, next) => {
    try {
      const auth = getOptionalAuthContext(res);
      const query = req.query as unknown as ListRestaurantsQuery;
      const result = await createDiscoveryService().listRestaurants(query, auth?.userId);
      sendPaginatedSuccess(res, result.items, result.pagination);
    } catch (error) {
      next(error);
    }
  },
);

restaurantsRouter.get(
  "/search",
  optionalAuth,
  validateRequest({ query: searchRestaurantsQuerySchema }),
  async (req, res, next) => {
    try {
      const auth = getOptionalAuthContext(res);
      const query = req.query as unknown as SearchRestaurantsQuery;
      const result = await createDiscoveryService().searchRestaurants(query, auth?.userId);
      sendPaginatedSuccess(res, result.items, result.pagination);
    } catch (error) {
      next(error);
    }
  },
);

/**
 * Authenticated personalized restaurant recommendations using the caller's stored profile
 * (city, diet, allergens, defaultBudget) derived strictly from the verified JWT.
 */
restaurantsRouter.get(
  "/recommended",
  requireAuth,
  validateRequest({ query: searchRestaurantsQuerySchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const query = req.query as unknown as SearchRestaurantsQuery;
      const result = await createDiscoveryService().searchRestaurants(query, auth.userId);
      sendPaginatedSuccess(res, result.items, result.pagination);
    } catch (error) {
      next(error);
    }
  },
);

restaurantsRouter.get(
  "/:restaurantId",
  validateRequest({ params: restaurantIdParamSchema }),
  async (req, res, next) => {
    try {
      const restaurantId = req.params.restaurantId ?? "";
      const detail = await createDiscoveryService().getRestaurantDetail(restaurantId);
      sendSuccess(res, detail);
    } catch (error) {
      next(error);
    }
  },
);

restaurantsRouter.get(
  "/:restaurantId/menu",
  optionalAuth,
  validateRequest({
    params: restaurantIdParamSchema,
    query: restaurantMenuQuerySchema,
  }),
  async (req, res, next) => {
    try {
      const auth = getOptionalAuthContext(res);
      const restaurantId = req.params.restaurantId ?? "";
      const query = req.query as unknown as RestaurantMenuQuery;
      const result = await createDiscoveryService().getRestaurantMenu(
        restaurantId,
        query,
        auth?.userId,
      );
      sendPaginatedSuccess(res, result.items, result.pagination);
    } catch (error) {
      next(error);
    }
  },
);
