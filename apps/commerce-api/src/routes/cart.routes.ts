import { Router, type Router as ExpressRouter } from "express";
import {
  addCartItemRequestSchema,
  cartItemIdParamSchema,
  replaceCartItemRequestSchema,
  updateCartItemRequestSchema,
} from "@twiggy/validation";
import { sendSuccess } from "../common/api-response.js";
import { getPrismaClient } from "../config/database.js";
import { getAuthContext, requireAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { CartService } from "../modules/cart/cart.service.js";

function createCartService(): CartService {
  return new CartService(getPrismaClient());
}

export const cartRouter: ExpressRouter = Router();

cartRouter.use(requireAuth);

cartRouter.get("/", async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const cart = await createCartService().getCart(auth.userId);
    sendSuccess(res, cart);
  } catch (error) {
    next(error);
  }
});

cartRouter.post(
  "/items",
  validateRequest({ body: addCartItemRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const cart = await createCartService().addItem(
        auth.userId,
        req.body.dishId,
        req.body.quantity,
      );
      sendSuccess(res, cart, 200);
    } catch (error) {
      next(error);
    }
  },
);

cartRouter.patch(
  "/items/:itemId",
  validateRequest({
    params: cartItemIdParamSchema,
    body: updateCartItemRequestSchema,
  }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const itemId = req.params.itemId ?? "";
      const cart = await createCartService().updateItemQuantity(
        auth.userId,
        itemId,
        req.body.quantity,
      );
      sendSuccess(res, cart);
    } catch (error) {
      next(error);
    }
  },
);

cartRouter.delete(
  "/items/:itemId",
  validateRequest({ params: cartItemIdParamSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const itemId = req.params.itemId ?? "";
      const cart = await createCartService().removeItem(auth.userId, itemId);
      sendSuccess(res, cart);
    } catch (error) {
      next(error);
    }
  },
);

cartRouter.post(
  "/replace-item",
  validateRequest({ body: replaceCartItemRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const cart = await createCartService().replaceItem(
        auth.userId,
        req.body.oldItemId,
        req.body.newDishId,
        req.body.quantity,
      );
      sendSuccess(res, cart, 200);
    } catch (error) {
      next(error);
    }
  },
);

cartRouter.delete("/", async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const cart = await createCartService().clearCart(auth.userId);
    sendSuccess(res, cart);
  } catch (error) {
    next(error);
  }
});

cartRouter.post("/validate", async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const result = await createCartService().validateCart(auth.userId);
    sendSuccess(res, result);
  } catch (error) {
    next(error);
  }
});
