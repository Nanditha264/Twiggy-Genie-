import type { PrismaClient } from "@prisma/client";
import type { OrderStatus, OrderView } from "@twiggy/shared-types";
import { getOrderSimulatorIntervalMs } from "../../config/constants.js";
import { BusinessRuleError, ConflictError, NotFoundError } from "../../common/app-error.js";
import { mapPrismaError } from "../../repositories/catalog.repository.js";
import { orderEventBus } from "./order-events.js";
import {
  assertValidOrderTransition,
  CANCELLABLE_ORDER_STATUSES,
  getStatusTimestampField,
  SIMULATOR_NEXT_STATUS,
} from "./order.rules.js";
import {
  buildOrderLookupWhere,
  mapOrderView,
  orderFullInclude,
  OrdersRepository,
} from "./orders.repository.js";

export type OrderActor = "customer" | "restaurant" | "simulator";

export interface TransitionOrderOptions {
  orderId: string;
  toStatus: OrderStatus;
  actor: OrderActor;
  expectedFromStatus?: OrderStatus;
  userId?: string;
  reason?: string;
  stepDelayMs?: number;
  now?: Date;
}

/**
 * Single authoritative lifecycle transition engine for Twiggy Genie orders.
 * Enforces state-machine rules, ownership (for customer actions), conditional atomic updates
 * (preventing duplicate concurrent transitions), timestamps, and audit history.
 */
export class OrderLifecycleService {
  private readonly ordersRepository: OrdersRepository;

  constructor(private readonly prisma: PrismaClient) {
    this.ordersRepository = new OrdersRepository(prisma);
  }

  async transitionOrder(options: TransitionOrderOptions): Promise<OrderView> {
    const now = options.now ?? new Date();
    const stepDelayMs = options.stepDelayMs ?? getOrderSimulatorIntervalMs();

    try {
      let emittedFromStatus: OrderStatus | null = null;
      let emittedUserId = "";

      const updatedOrder = await this.ordersRepository.runSerializableTransaction(async (tx) => {
        const current = await tx.order.findFirst({
          where: buildOrderLookupWhere(options.orderId, options.userId),
          select: { id: true, userId: true, status: true },
        });

        if (!current) {
          throw new NotFoundError("Order not found");
        }
        emittedFromStatus = current.status;
        emittedUserId = current.userId;

        if (options.expectedFromStatus && current.status !== options.expectedFromStatus) {
          throw new ConflictError(
            `Order status changed concurrently (expected "${options.expectedFromStatus}", found "${current.status}").`,
            { expectedFromStatus: options.expectedFromStatus, currentStatus: current.status },
            "ORDER_STATUS_CONFLICT",
          );
        }

        if (
          options.toStatus === "CANCELLED" &&
          !CANCELLABLE_ORDER_STATUSES.includes(current.status)
        ) {
          throw new BusinessRuleError(
            "CANCELLATION_NOT_ALLOWED",
            `Orders in status "${current.status}" cannot be cancelled.`,
            { status: current.status },
          );
        }

        assertValidOrderTransition(current.status, options.toStatus);

        const timestampField = getStatusTimestampField(options.toStatus);
        const hasNextSimulatorStep = Boolean(SIMULATOR_NEXT_STATUS[options.toStatus]);
        const nextTransitionAt = hasNextSimulatorStep
          ? new Date(now.getTime() + stepDelayMs)
          : null;

        // Conditional atomic update guards against two workers advancing the same transition.
        const updatedCount = await tx.order.updateMany({
          where: {
            id: current.id,
            status: current.status,
          },
          data: {
            status: options.toStatus,
            [timestampField]: now,
            nextTransitionAt,
            ...(options.toStatus === "CANCELLED"
              ? { cancellationReason: options.reason ?? "Cancelled by customer" }
              : {}),
            ...(options.toStatus === "REJECTED"
              ? { rejectionReason: options.reason ?? "Rejected by restaurant" }
              : {}),
          },
        });

        if (updatedCount.count !== 1) {
          throw new ConflictError(
            "Order transitioned concurrently by another process.",
            { orderId: current.id },
            "ORDER_STATUS_CONFLICT",
          );
        }

        await tx.orderStatusHistory.create({
          data: {
            orderId: current.id,
            fromStatus: current.status,
            toStatus: options.toStatus,
            actor: options.actor,
            reason: options.reason ?? null,
          },
        });

        const hydrated = await tx.order.findUniqueOrThrow({
          where: { id: current.id },
          include: orderFullInclude,
        });
        return mapOrderView(hydrated);
      });

      // Emit ONLY after the PostgreSQL Serializable transaction has committed.
      orderEventBus.publish({
        eventId: `${updatedOrder.id}:${updatedOrder.status}:${updatedOrder.updatedAt}`,
        orderId: updatedOrder.id,
        orderNumber: updatedOrder.orderNumber,
        userId: emittedUserId,
        fromStatus: emittedFromStatus,
        toStatus: updatedOrder.status,
        actor: options.actor,
        reason: options.reason ?? null,
        updatedAt: updatedOrder.updatedAt,
      });

      return updatedOrder;
    } catch (error) {
      throw mapPrismaError(error, "transitioning order status");
    }
  }

  /**
   * Internal restaurant-side acceptance (only valid from PLACED).
   * Not exposed as an unrestricted public HTTP endpoint.
   */
  async acceptOrder(orderId: string, stepDelayMs?: number, now?: Date): Promise<OrderView> {
    return this.transitionOrder({
      orderId,
      toStatus: "ACCEPTED",
      expectedFromStatus: "PLACED",
      actor: "restaurant",
      reason: "Accepted by restaurant",
      stepDelayMs,
      now,
    });
  }

  /**
   * Internal restaurant-side rejection (only valid from PLACED, requires reason).
   * Not exposed as an unrestricted public HTTP endpoint.
   */
  async rejectOrder(orderId: string, reason: string, now?: Date): Promise<OrderView> {
    const trimmed = reason.trim();
    if (!trimmed) {
      throw new BusinessRuleError("REJECTION_REASON_REQUIRED", "Rejection reason is required.");
    }
    return this.transitionOrder({
      orderId,
      toStatus: "REJECTED",
      expectedFromStatus: "PLACED",
      actor: "restaurant",
      reason: trimmed,
      now,
    });
  }

  async cancelOrder(userId: string, orderId: string, reason?: string): Promise<OrderView> {
    return this.transitionOrder({
      orderId,
      userId,
      toStatus: "CANCELLED",
      actor: "customer",
      reason: reason?.trim() || "Cancelled by customer",
    });
  }
}
