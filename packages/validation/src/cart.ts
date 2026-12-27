import { z } from "zod";

export const MAX_CART_ITEM_QUANTITY = 50;

export const cartQuantitySchema = z
  .number()
  .int("Quantity must be a whole number")
  .positive("Quantity must be at least 1")
  .max(MAX_CART_ITEM_QUANTITY, `Quantity must not exceed ${MAX_CART_ITEM_QUANTITY}`);

/**
 * Strictly rejects any client-supplied price, subtotal, userId, restaurantId, diet, or allergens.
 */
export const addCartItemRequestSchema = z
  .object({
    dishId: z.string().trim().min(1, "dishId is required").max(64),
    quantity: cartQuantitySchema.default(1),
  })
  .strict();

export type AddCartItemRequest = z.infer<typeof addCartItemRequestSchema>;

export const updateCartItemRequestSchema = z
  .object({
    quantity: cartQuantitySchema,
  })
  .strict();

export type UpdateCartItemRequest = z.infer<typeof updateCartItemRequestSchema>;

export const cartItemIdParamSchema = z.object({
  itemId: z.string().trim().uuid("Invalid cart item id"),
});

export const replaceCartItemRequestSchema = z
  .object({
    oldItemId: z.string().trim().uuid("Invalid cart item id"),
    newDishId: z.string().trim().min(1, "newDishId is required").max(64),
    quantity: cartQuantitySchema.default(1),
  })
  .strict();

export type ReplaceCartItemRequest = z.infer<typeof replaceCartItemRequestSchema>;
