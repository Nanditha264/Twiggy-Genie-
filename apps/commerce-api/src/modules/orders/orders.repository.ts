import { Prisma, type PrismaClient } from "@prisma/client";
import type { OrderTrackingView, OrderView } from "@twiggy/shared-types";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildOrderLookupWhere(identifier: string, userId?: string): Prisma.OrderWhereInput {
  const idMatch: Prisma.OrderWhereInput = UUID_REGEX.test(identifier)
    ? { OR: [{ id: identifier }, { orderNumber: identifier }] }
    : { orderNumber: identifier };
  return userId ? { AND: [{ userId }, idMatch] } : idMatch;
}

export const orderFullInclude = {
  restaurant: {
    select: {
      id: true,
      sourceId: true,
      name: true,
      city: true,
    },
  },
  items: {
    orderBy: { dishSourceIdSnapshot: "asc" as const },
    select: {
      id: true,
      dishId: true,
      dishSourceIdSnapshot: true,
      dishNameSnapshot: true,
      unitPrice: true,
      quantity: true,
      subtotal: true,
    },
  },
  history: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      fromStatus: true,
      toStatus: true,
      actor: true,
      reason: true,
      createdAt: true,
    },
  },
} satisfies Prisma.OrderInclude;

export type FullOrderRow = Prisma.OrderGetPayload<{ include: typeof orderFullInclude }>;

export function mapOrderView(row: FullOrderRow): OrderView {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    restaurant: row.restaurant,
    items: row.items.map((item) => ({
      id: item.id,
      dishId: item.dishId,
      dishSourceIdSnapshot: item.dishSourceIdSnapshot,
      dishNameSnapshot: item.dishNameSnapshot,
      unitPrice: Number(item.unitPrice.toFixed(2)),
      quantity: item.quantity,
      subtotal: Number(item.subtotal.toFixed(2)),
    })),
    subtotal: Number(row.subtotal.toFixed(2)),
    deliveryFee: Number(row.deliveryFee.toFixed(2)),
    total: Number(row.total.toFixed(2)),
    currency: "INR",
    cancellationReason: row.cancellationReason,
    rejectionReason: row.rejectionReason,
    timestamps: {
      placedAt: row.placedAt.toISOString(),
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      preparingAt: row.preparingAt?.toISOString() ?? null,
      outForDeliveryAt: row.outForDeliveryAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      rejectedAt: row.rejectedAt?.toISOString() ?? null,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapOrderTrackingView(row: FullOrderRow): OrderTrackingView {
  return {
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    restaurant: row.restaurant,
    total: Number(row.total.toFixed(2)),
    currency: "INR",
    cancellationReason: row.cancellationReason,
    rejectionReason: row.rejectionReason,
    timestamps: {
      placedAt: row.placedAt.toISOString(),
      acceptedAt: row.acceptedAt?.toISOString() ?? null,
      preparingAt: row.preparingAt?.toISOString() ?? null,
      outForDeliveryAt: row.outForDeliveryAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      cancelledAt: row.cancelledAt?.toISOString() ?? null,
      rejectedAt: row.rejectedAt?.toISOString() ?? null,
    },
    history: row.history.map((entry) => ({
      id: entry.id,
      fromStatus: entry.fromStatus,
      toStatus: entry.toStatus,
      actor: entry.actor,
      reason: entry.reason,
      createdAt: entry.createdAt.toISOString(),
    })),
  };
}

export class OrdersRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async runSerializableTransaction<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    maxRetries = 4,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        return await this.prisma.$transaction(operation, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
          timeout: 15_000,
        });
      } catch (error) {
        lastError = error;
        const isRetryable =
          error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2034";
        if (!isRetryable || attempt === maxRetries) {
          throw error;
        }
      }
    }
    throw lastError;
  }

  async invalidateCartConfirmations(
    tx: Prisma.TransactionClient,
    cartId: string,
    now: Date = new Date(),
  ): Promise<number> {
    const result = await tx.orderConfirmation.updateMany({
      where: {
        cartId,
        consumedAt: null,
        invalidatedAt: null,
      },
      data: { invalidatedAt: now },
    });
    return result.count;
  }
}
