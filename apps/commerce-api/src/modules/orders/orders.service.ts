import { Prisma, type PrismaClient } from "@prisma/client";
import type {
  OrderPreviewResponse,
  OrderTrackingView,
  OrderView,
  PaginationMeta,
} from "@twiggy/shared-types";
import type { ListOrdersQuery } from "@twiggy/validation";
import {
  getConfirmationExpiryMinutes,
  getHighValueThresholdInr,
  getOrderSimulatorIntervalMs,
} from "../../config/constants.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../common/app-error.js";
import { mapPrismaError } from "../../repositories/catalog.repository.js";
import { UserRepository } from "../../repositories/user.repository.js";
import { CartRepository } from "../cart/cart.repository.js";
import { buildCartViewAndIssues, type UserSafetyProfile } from "../cart/cart.rules.js";
import {
  generateConfirmationToken,
  generateOrderNumber,
  getDeliveryFeeDecimal,
  hashCartSnapshot,
  hashConfirmationToken,
  safeHashEquals,
} from "./order.rules.js";
import { orderEventBus } from "./order-events.js";
import { OrderLifecycleService } from "./order-lifecycle.service.js";
import {
  buildOrderLookupWhere,
  mapOrderTrackingView,
  mapOrderView,
  orderFullInclude,
  OrdersRepository,
} from "./orders.repository.js";

export class OrdersService {
  private readonly cartRepository: CartRepository;
  private readonly userRepository: UserRepository;
  private readonly ordersRepository: OrdersRepository;
  private readonly lifecycleService: OrderLifecycleService;

  constructor(private readonly prisma: PrismaClient) {
    this.cartRepository = new CartRepository(prisma);
    this.userRepository = new UserRepository(prisma);
    this.ordersRepository = new OrdersRepository(prisma);
    this.lifecycleService = new OrderLifecycleService(prisma);
  }

  private async loadUserSafetyProfile(
    userId: string,
    tx: Prisma.TransactionClient = this.prisma,
  ): Promise<UserSafetyProfile> {
    const profile =
      tx === this.prisma
        ? await this.userRepository.findProfileById(userId)
        : await tx.user
            .findUnique({
              where: { id: userId },
              select: {
                id: true,
                diet: true,
                defaultBudget: true,
                allergens: {
                  select: { allergen: { select: { name: true } } },
                  orderBy: { allergen: { name: "asc" } },
                },
              },
            })
            .then((row) =>
              row
                ? {
                    id: row.id,
                    diet: row.diet,
                    defaultBudget: row.defaultBudget !== null ? Number(row.defaultBudget) : null,
                    allergens: row.allergens.map((a) => a.allergen.name),
                  }
                : null,
            );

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

  /**
   * Generates a complete server-computed order preview and a single-use expiring confirmation ID.
   * Stores only the SHA-256 hash of the confirmation ID. Never creates an order or mutates the cart.
   */
  async previewOrder(userId: string): Promise<OrderPreviewResponse> {
    try {
      const user = await this.loadUserSafetyProfile(userId);
      const cart = await this.cartRepository.findActiveCart(userId);

      if (!cart || cart.items.length === 0 || !cart.restaurant) {
        throw new BusinessRuleError("EMPTY_CART", "Cannot preview an order with an empty cart.");
      }

      const { cart: cartView, errors } = buildCartViewAndIssues({
        cartId: cart.id,
        restaurant: cart.restaurant,
        items: cart.items,
        user,
        updatedAt: cart.updatedAt,
      });

      if (errors.length > 0) {
        throw new BusinessRuleError(
          "CART_VALIDATION_FAILED",
          "Cart contains items that cannot be ordered. Resolve validation errors first.",
          { errors },
        );
      }

      const subtotalDecimal = new Prisma.Decimal(cartView.subtotal.toFixed(2));
      const deliveryFeeDecimal = getDeliveryFeeDecimal();
      const totalDecimal = subtotalDecimal.add(deliveryFeeDecimal).toDecimalPlaces(2);
      const highValueThreshold = getHighValueThresholdInr();
      const requiresAdditionalConfirmation = totalDecimal.gt(
        new Prisma.Decimal(highValueThreshold.toFixed(2)),
      );

      const snapshotHash = hashCartSnapshot({
        cartId: cart.id,
        userId,
        userDiet: user.diet,
        userAllergens: user.allergens,
        restaurantId: cart.restaurant.id,
        items: cart.items.map((item) => ({
          dishId: item.dishId,
          dishName: item.dish.name,
          quantity: item.quantity,
          unitPrice: item.dish.price.toDecimalPlaces(2),
          subtotal: item.dish.price.mul(item.quantity).toDecimalPlaces(2),
        })),
        subtotal: subtotalDecimal,
        deliveryFee: deliveryFeeDecimal,
        total: totalDecimal,
      });

      const rawToken = generateConfirmationToken();
      const tokenHash = hashConfirmationToken(rawToken);
      const expiryMinutes = getConfirmationExpiryMinutes();
      const expiresAt = new Date(Date.now() + expiryMinutes * 60_000);

      await this.prisma.orderConfirmation.create({
        data: {
          tokenHash,
          userId,
          cartId: cart.id,
          cartSnapshotHash: snapshotHash,
          subtotalSnapshot: subtotalDecimal,
          deliveryFeeSnapshot: deliveryFeeDecimal,
          totalSnapshot: totalDecimal,
          requiresAdditionalConfirmation,
          expiresAt,
        },
      });

      return {
        orderPreview: {
          restaurant: {
            id: cart.restaurant.id,
            sourceId: cart.restaurant.sourceId,
            name: cart.restaurant.name,
            city: cart.restaurant.city,
            openHours: cart.restaurant.openHours,
          },
          items: cartView.items.map((item) => ({
            dishId: item.dishId,
            dishSourceId: item.dishSourceId,
            dishName: item.dishName,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            subtotal: item.itemSubtotal,
            allergens: item.allergens,
          })),
          subtotal: Number(subtotalDecimal.toFixed(2)),
          deliveryFee: Number(deliveryFeeDecimal.toFixed(2)),
          total: Number(totalDecimal.toFixed(2)),
          currency: "INR",
          highValueThreshold,
          requiresAdditionalConfirmation,
          budgetExceeded: cartView.budget.exceeded,
          amountOverBudget: cartView.budget.amountOverBudget,
        },
        confirmationId: rawToken,
        expiresAt: expiresAt.toISOString(),
      };
    } catch (error) {
      throw mapPrismaError(error, "previewing order");
    }
  }

  /**
   * Atomically verifies and consumes a single-use confirmation ID, revalidates live DB state,
   * creates the Order + OrderItem snapshots + initial status history, clears the cart,
   * and invalidates any other pending confirmations for that cart.
   */
  async placeOrder(
    userId: string,
    rawConfirmationId: string,
    highValueAcknowledged?: boolean,
  ): Promise<OrderView> {
    const tokenHash = hashConfirmationToken(rawConfirmationId);

    try {
      const placedOrder = await this.ordersRepository.runSerializableTransaction(async (tx) => {
        const now = new Date();
        const confirmation = await tx.orderConfirmation.findUnique({
          where: { tokenHash },
        });

        // Do not leak existence of another user's confirmation token.
        if (!confirmation || confirmation.userId !== userId) {
          throw new BusinessRuleError(
            "INVALID_CONFIRMATION",
            "Confirmation ID is invalid or does not belong to the authenticated user.",
          );
        }

        if (confirmation.consumedAt !== null) {
          throw new ConflictError(
            "This confirmation ID has already been used.",
            undefined,
            "CONFIRMATION_ALREADY_USED",
          );
        }

        if (confirmation.invalidatedAt !== null) {
          throw new ConflictError(
            "This confirmation ID has been invalidated because the cart changed. Generate a new order preview.",
            undefined,
            "CONFIRMATION_INVALIDATED",
          );
        }

        if (confirmation.expiresAt.getTime() <= now.getTime()) {
          throw new BusinessRuleError(
            "CONFIRMATION_EXPIRED",
            "This confirmation ID has expired. Generate a new order preview.",
          );
        }

        const user = await this.loadUserSafetyProfile(userId, tx);
        const cart = await this.cartRepository.findActiveCart(userId, tx);
        if (
          !cart ||
          cart.items.length === 0 ||
          !cart.restaurant ||
          cart.id !== confirmation.cartId
        ) {
          throw new ConflictError(
            "Cart is empty or changed since preview. Generate a new order preview.",
            undefined,
            "CART_SNAPSHOT_MISMATCH",
          );
        }

        const { cart: cartView, errors } = buildCartViewAndIssues({
          cartId: cart.id,
          restaurant: cart.restaurant,
          items: cart.items,
          user,
          updatedAt: cart.updatedAt,
        });

        if (errors.length > 0) {
          throw new BusinessRuleError(
            "CART_VALIDATION_FAILED",
            "Cart is no longer valid for placement.",
            { errors },
          );
        }

        const subtotalDecimal = new Prisma.Decimal(cartView.subtotal.toFixed(2));
        const deliveryFeeDecimal = getDeliveryFeeDecimal();
        const totalDecimal = subtotalDecimal.add(deliveryFeeDecimal).toDecimalPlaces(2);

        const currentSnapshotHash = hashCartSnapshot({
          cartId: cart.id,
          userId,
          userDiet: user.diet,
          userAllergens: user.allergens,
          restaurantId: cart.restaurant.id,
          items: cart.items.map((item) => ({
            dishId: item.dishId,
            dishName: item.dish.name,
            quantity: item.quantity,
            unitPrice: item.dish.price.toDecimalPlaces(2),
            subtotal: item.dish.price.mul(item.quantity).toDecimalPlaces(2),
          })),
          subtotal: subtotalDecimal,
          deliveryFee: deliveryFeeDecimal,
          total: totalDecimal,
        });

        if (!safeHashEquals(confirmation.cartSnapshotHash, currentSnapshotHash)) {
          await tx.orderConfirmation.update({
            where: { id: confirmation.id },
            data: { invalidatedAt: now },
          });
          throw new ConflictError(
            "Cart contents, pricing, or user preferences changed since preview. Generate a new order preview.",
            undefined,
            "CART_SNAPSHOT_MISMATCH",
          );
        }

        if (confirmation.requiresAdditionalConfirmation && highValueAcknowledged !== true) {
          throw new BusinessRuleError(
            "HIGH_VALUE_ACKNOWLEDGEMENT_REQUIRED",
            `Orders above ₹${getHighValueThresholdInr()} require explicit highValueAcknowledged confirmation.`,
            {
              highValueThreshold: getHighValueThresholdInr(),
              total: Number(totalDecimal.toFixed(2)),
            },
          );
        }

        // Atomic single-use consumption guard
        const consumed = await tx.orderConfirmation.updateMany({
          where: {
            id: confirmation.id,
            consumedAt: null,
            invalidatedAt: null,
          },
          data: { consumedAt: now },
        });
        if (consumed.count !== 1) {
          throw new ConflictError(
            "This confirmation ID has already been consumed.",
            undefined,
            "CONFIRMATION_ALREADY_USED",
          );
        }

        // Invalidate any other outstanding confirmations for this cart
        await this.ordersRepository.invalidateCartConfirmations(tx, cart.id, now);

        const order = await tx.order.create({
          data: {
            orderNumber: generateOrderNumber(now),
            userId,
            restaurantId: cart.restaurant.id,
            confirmationId: confirmation.id,
            status: "PLACED",
            subtotal: subtotalDecimal,
            deliveryFee: deliveryFeeDecimal,
            total: totalDecimal,
            currency: "INR",
            placedAt: now,
            nextTransitionAt: new Date(now.getTime() + getOrderSimulatorIntervalMs()),
            items: {
              create: cart.items.map((item) => {
                const unitPrice = item.dish.price.toDecimalPlaces(2);
                const subtotal = unitPrice.mul(item.quantity).toDecimalPlaces(2);
                return {
                  dishId: item.dishId,
                  dishSourceIdSnapshot: item.dish.sourceId,
                  dishNameSnapshot: item.dish.name,
                  unitPrice,
                  quantity: item.quantity,
                  subtotal,
                };
              }),
            },
            history: {
              create: {
                fromStatus: null,
                toStatus: "PLACED",
                actor: "customer",
                reason: "Order placed with verified confirmation ID",
              },
            },
          },
          include: orderFullInclude,
        });

        // Clear active cart atomically inside the same transaction
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        await tx.cart.update({
          where: { id: cart.id },
          data: { restaurantId: null },
        });

        return mapOrderView(order);
      });

      // Publish initial order placement event ONLY after DB commit succeeds.
      orderEventBus.publish({
        eventId: `${placedOrder.id}:${placedOrder.status}:${placedOrder.updatedAt}`,
        orderId: placedOrder.id,
        orderNumber: placedOrder.orderNumber,
        userId,
        fromStatus: null,
        toStatus: placedOrder.status,
        actor: "customer",
        reason: "Order placed with verified confirmation ID",
        updatedAt: placedOrder.updatedAt,
      });

      return placedOrder;
    } catch (error) {
      throw mapPrismaError(error, "placing order");
    }
  }

  async listOrders(
    userId: string,
    query: ListOrdersQuery,
  ): Promise<{ items: OrderView[]; pagination: PaginationMeta }> {
    try {
      const where: Prisma.OrderWhereInput = {
        userId,
        ...(query.status ? { status: query.status } : {}),
      };
      const skip = (query.page - 1) * query.limit;

      const [rows, total] = await Promise.all([
        this.prisma.order.findMany({
          where,
          include: orderFullInclude,
          orderBy: [{ createdAt: query.sortOrder }, { id: "asc" }],
          skip,
          take: query.limit,
        }),
        this.prisma.order.count({ where }),
      ]);

      return {
        items: rows.map(mapOrderView),
        pagination: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / query.limit),
        },
      };
    } catch (error) {
      throw mapPrismaError(error, "listing orders");
    }
  }

  async getOrderDetail(userId: string, orderId: string): Promise<OrderView> {
    try {
      const row = await this.prisma.order.findFirst({
        where: buildOrderLookupWhere(orderId, userId),
        include: orderFullInclude,
      });
      if (!row) {
        throw new NotFoundError("Order not found");
      }
      return mapOrderView(row);
    } catch (error) {
      throw mapPrismaError(error, "loading order detail");
    }
  }

  async trackOrder(userId: string, orderId: string): Promise<OrderTrackingView> {
    try {
      const row = await this.prisma.order.findFirst({
        where: buildOrderLookupWhere(orderId, userId),
        include: orderFullInclude,
      });
      if (!row) {
        throw new NotFoundError("Order not found");
      }
      return mapOrderTrackingView(row);
    } catch (error) {
      throw mapPrismaError(error, "tracking order");
    }
  }

  async cancelOrder(userId: string, orderId: string, reason?: string): Promise<OrderView> {
    return this.lifecycleService.cancelOrder(userId, orderId, reason);
  }
}
