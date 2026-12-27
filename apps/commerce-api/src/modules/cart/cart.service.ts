import type { PrismaClient } from "@prisma/client";
import type { CartValidationResult, CartView } from "@twiggy/shared-types";
import { MAX_CART_ITEM_QUANTITY } from "@twiggy/validation";
import { ConflictError, NotFoundError, ValidationError } from "../../common/app-error.js";
import { mapPrismaError } from "../../repositories/catalog.repository.js";
import { UserRepository } from "../../repositories/user.repository.js";
import { CartRepository } from "./cart.repository.js";
import { OrdersRepository } from "../orders/orders.repository.js";
import {
  assertDishEligibleForCart,
  buildCartViewAndIssues,
  buildEmptyCartView,
  type UserSafetyProfile,
} from "./cart.rules.js";

export class CartService {
  private readonly cartRepository: CartRepository;
  private readonly userRepository: UserRepository;
  private readonly ordersRepository: OrdersRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.cartRepository = new CartRepository(prisma);
    this.userRepository = new UserRepository(prisma);
    this.ordersRepository = new OrdersRepository(prisma);
  }

  private async loadUserSafetyProfile(userId: string): Promise<UserSafetyProfile> {
    const profile = await this.userRepository.findProfileById(userId);
    if (!profile) {
      throw new NotFoundError("Authenticated user profile not found");
    }
    return {
      id: profile.id,
      diet: profile.diet,
      allergens: profile.allergens,
      defaultBudget: profile.defaultBudget,
    };
  }

  async getCart(userId: string): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);
      const cart = await this.cartRepository.findActiveCart(userId);
      if (!cart || cart.items.length === 0) {
        return buildEmptyCartView(user, cart?.id ?? null, cart?.updatedAt.toISOString() ?? null);
      }
      return buildCartViewAndIssues({
        cartId: cart.id,
        restaurant: cart.restaurant,
        items: cart.items,
        user,
        updatedAt: cart.updatedAt,
      }).cart;
    } catch (error) {
      throw mapPrismaError(error, "retrieving cart");
    }
  }

  async addItem(userId: string, dishId: string, quantity: number): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);

      return await this.cartRepository.runSerializableTransaction(async (tx) => {
        const dish = await this.cartRepository.findDishForCart(dishId, tx);
        if (!dish) {
          throw new NotFoundError(`Dish not found: ${dishId}`);
        }

        assertDishEligibleForCart(dish, user);

        const cart = await this.cartRepository.getOrCreateActiveCart(tx, userId);

        if (cart.restaurantId !== null && cart.restaurantId !== dish.restaurantId) {
          const existingRestaurant = await tx.restaurant.findUnique({
            where: { id: cart.restaurantId },
            select: { sourceId: true, name: true },
          });
          throw new ConflictError(
            `Cart already contains items from "${existingRestaurant?.name ?? "another restaurant"}" (${existingRestaurant?.sourceId ?? "unknown"}). Clear your cart before adding dishes from "${dish.restaurant.name}" (${dish.restaurant.sourceId}).`,
            {
              currentRestaurantSourceId: existingRestaurant?.sourceId,
              requestedRestaurantSourceId: dish.restaurant.sourceId,
            },
            "CROSS_RESTAURANT_CONFLICT",
          );
        }

        if (cart.restaurantId === null) {
          await tx.cart.update({
            where: { id: cart.id },
            data: { restaurantId: dish.restaurantId },
          });
        }

        const existingItem = await tx.cartItem.findUnique({
          where: { cartId_dishId: { cartId: cart.id, dishId: dish.id } },
          select: { id: true, quantity: true },
        });

        if (existingItem) {
          const newQuantity = existingItem.quantity + quantity;
          if (newQuantity > MAX_CART_ITEM_QUANTITY) {
            throw new ValidationError(
              `Total quantity for "${dish.name}" (${dish.sourceId}) cannot exceed ${MAX_CART_ITEM_QUANTITY}.`,
              { currentQuantity: existingItem.quantity, addedQuantity: quantity },
            );
          }
          await tx.cartItem.update({
            where: { id: existingItem.id },
            data: {
              quantity: newQuantity,
            },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: cart.id,
              dishId: dish.id,
              quantity,
              unitPriceSnapshot: dish.price,
            },
          });
        }

        // Proactively invalidate any pending order confirmations for this cart.
        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id);

        const hydrated = await this.cartRepository.findActiveCart(userId, tx);
        if (!hydrated) {
          throw new NotFoundError("Cart could not be reloaded after mutation");
        }
        return buildCartViewAndIssues({
          cartId: hydrated.id,
          restaurant: hydrated.restaurant,
          items: hydrated.items,
          user,
          updatedAt: hydrated.updatedAt,
        }).cart;
      });
    } catch (error) {
      throw mapPrismaError(error, "adding item to cart");
    }
  }

  async updateItemQuantity(userId: string, itemId: string, quantity: number): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);

      return await this.cartRepository.runSerializableTransaction(async (tx) => {
        const cart = await tx.cart.findFirst({
          where: { userId, status: "ACTIVE" },
          select: { id: true },
        });
        if (!cart) {
          throw new NotFoundError("Cart item not found");
        }

        const item = await tx.cartItem.findFirst({
          where: { id: itemId, cartId: cart.id },
          select: {
            id: true,
            dish: {
              select: {
                id: true,
                sourceId: true,
                name: true,
                vegType: true,
                jainFriendly: true,
                price: true,
                restaurant: {
                  select: {
                    sourceId: true,
                    name: true,
                    isOpen: true,
                  },
                },
                allergens: {
                  select: { allergen: { select: { name: true } } },
                },
              },
            },
          },
        });
        if (!item) {
          throw new NotFoundError("Cart item not found");
        }

        assertDishEligibleForCart(
          {
            sourceId: item.dish.sourceId,
            name: item.dish.name,
            vegType: item.dish.vegType,
            jainFriendly: item.dish.jainFriendly,
            price: item.dish.price,
            allergens: item.dish.allergens.map((a) => a.allergen.name),
            restaurant: item.dish.restaurant,
          },
          user,
        );

        await tx.cartItem.update({
          where: { id: item.id },
          data: { quantity },
        });

        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id);

        const hydrated = await this.cartRepository.findActiveCart(userId, tx);
        if (!hydrated) {
          throw new NotFoundError("Cart could not be reloaded after update");
        }
        return buildCartViewAndIssues({
          cartId: hydrated.id,
          restaurant: hydrated.restaurant,
          items: hydrated.items,
          user,
          updatedAt: hydrated.updatedAt,
        }).cart;
      });
    } catch (error) {
      throw mapPrismaError(error, "updating cart item");
    }
  }

  async removeItem(userId: string, itemId: string): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);

      return await this.cartRepository.runSerializableTransaction(async (tx) => {
        const cart = await tx.cart.findFirst({
          where: { userId, status: "ACTIVE" },
          select: { id: true },
        });
        if (!cart) {
          throw new NotFoundError("Cart item not found");
        }

        const deleted = await tx.cartItem.deleteMany({
          where: { id: itemId, cartId: cart.id },
        });
        if (deleted.count === 0) {
          throw new NotFoundError("Cart item not found");
        }

        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id);

        const remainingCount = await tx.cartItem.count({
          where: { cartId: cart.id },
        });
        if (remainingCount === 0) {
          const updatedCart = await tx.cart.update({
            where: { id: cart.id },
            data: { restaurantId: null },
            select: { id: true, updatedAt: true },
          });
          return buildEmptyCartView(user, updatedCart.id, updatedCart.updatedAt.toISOString());
        }

        const hydrated = await this.cartRepository.findActiveCart(userId, tx);
        if (!hydrated) {
          return buildEmptyCartView(user);
        }
        return buildCartViewAndIssues({
          cartId: hydrated.id,
          restaurant: hydrated.restaurant,
          items: hydrated.items,
          user,
          updatedAt: hydrated.updatedAt,
        }).cart;
      });
    } catch (error) {
      throw mapPrismaError(error, "removing cart item");
    }
  }

  async clearCart(userId: string): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);

      return await this.cartRepository.runSerializableTransaction(async (tx) => {
        const cart = await tx.cart.findFirst({
          where: { userId, status: "ACTIVE" },
          select: { id: true },
        });
        if (!cart) {
          return buildEmptyCartView(user);
        }

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id);
        const cleared = await tx.cart.update({
          where: { id: cart.id },
          data: { restaurantId: null },
          select: { id: true, updatedAt: true },
        });
        return buildEmptyCartView(user, cleared.id, cleared.updatedAt.toISOString());
      });
    } catch (error) {
      throw mapPrismaError(error, "clearing cart");
    }
  }

  /**
   * Atomically replaces one existing cart item with a validated replacement dish inside
   * a single Serializable PostgreSQL transaction.
   *
   * Security & integrity:
   * - Validates the new dish against the user's diet, Jain, allergen, and open-restaurant rules
   *   BEFORE deleting the existing item.
   * - Allows switching restaurants ONLY if `oldItemId` is the sole item in the cart; otherwise
   *   rejects with 409 CROSS_RESTAURANT_CONFLICT without mutating the cart.
   * - Invalidates any pending order confirmation tokens.
   */
  async replaceItem(
    userId: string,
    oldItemId: string,
    newDishId: string,
    quantity: number,
  ): Promise<CartView> {
    try {
      const user = await this.loadUserSafetyProfile(userId);

      return await this.cartRepository.runSerializableTransaction(async (tx) => {
        const cart = await tx.cart.findFirst({
          where: { userId, status: "ACTIVE" },
          select: { id: true, restaurantId: true },
        });
        if (!cart) {
          throw new NotFoundError("Cart item not found");
        }

        const oldItem = await tx.cartItem.findFirst({
          where: { id: oldItemId, cartId: cart.id },
          select: { id: true, dishId: true },
        });
        if (!oldItem) {
          throw new NotFoundError("Cart item not found");
        }

        const newDish = await this.cartRepository.findDishForCart(newDishId, tx);
        if (!newDish) {
          throw new NotFoundError(`Dish not found: ${newDishId}`);
        }

        // Validate replacement strictly BEFORE any cart mutation.
        assertDishEligibleForCart(newDish, user);

        const otherItemsCount = await tx.cartItem.count({
          where: { cartId: cart.id, id: { not: oldItem.id } },
        });

        if (otherItemsCount > 0 && cart.restaurantId !== newDish.restaurantId) {
          const existingRestaurant = cart.restaurantId
            ? await tx.restaurant.findUnique({
                where: { id: cart.restaurantId },
                select: { sourceId: true, name: true },
              })
            : null;
          throw new ConflictError(
            `Cannot replace with a dish from "${newDish.restaurant.name}" (${newDish.restaurant.sourceId}) while other items from "${existingRestaurant?.name ?? "another restaurant"}" remain in your cart.`,
            {
              currentRestaurantSourceId: existingRestaurant?.sourceId,
              requestedRestaurantSourceId: newDish.restaurant.sourceId,
            },
            "CROSS_RESTAURANT_CONFLICT",
          );
        }

        await tx.cartItem.delete({ where: { id: oldItem.id } });

        if (cart.restaurantId !== newDish.restaurantId) {
          await tx.cart.update({
            where: { id: cart.id },
            data: { restaurantId: newDish.restaurantId },
          });
        }

        const existingTarget = await tx.cartItem.findUnique({
          where: { cartId_dishId: { cartId: cart.id, dishId: newDish.id } },
          select: { id: true, quantity: true },
        });
        if (existingTarget) {
          const nextQty = existingTarget.quantity + quantity;
          if (nextQty > MAX_CART_ITEM_QUANTITY) {
            throw new ValidationError(
              `Total quantity for "${newDish.name}" (${newDish.sourceId}) cannot exceed ${MAX_CART_ITEM_QUANTITY}.`,
            );
          }
          await tx.cartItem.update({
            where: { id: existingTarget.id },
            data: { quantity: nextQty },
          });
        } else {
          await tx.cartItem.create({
            data: {
              cartId: cart.id,
              dishId: newDish.id,
              quantity,
              unitPriceSnapshot: newDish.price,
            },
          });
        }

        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id);

        const hydrated = await this.cartRepository.findActiveCart(userId, tx);
        if (!hydrated) {
          throw new NotFoundError("Cart could not be reloaded after replacement");
        }
        return buildCartViewAndIssues({
          cartId: hydrated.id,
          restaurant: hydrated.restaurant,
          items: hydrated.items,
          user,
          updatedAt: hydrated.updatedAt,
        }).cart;
      });
    } catch (error) {
      throw mapPrismaError(error, "replacing cart item");
    }
  }

  async validateCart(userId: string): Promise<CartValidationResult> {
    try {
      const user = await this.loadUserSafetyProfile(userId);
      const cart = await this.cartRepository.findActiveCart(userId);
      if (!cart || cart.items.length === 0) {
        return {
          valid: true,
          errors: [],
          warnings: [],
          cart: buildEmptyCartView(user, cart?.id ?? null, cart?.updatedAt.toISOString() ?? null),
        };
      }

      const {
        cart: view,
        errors,
        warnings,
      } = buildCartViewAndIssues({
        cartId: cart.id,
        restaurant: cart.restaurant,
        items: cart.items,
        user,
        updatedAt: cart.updatedAt,
      });

      return {
        valid: errors.length === 0,
        errors,
        warnings,
        cart: view,
      };
    } catch (error) {
      throw mapPrismaError(error, "validating cart");
    }
  }
}
