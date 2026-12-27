import type { PrismaClient } from "@prisma/client";
import type { OrderStatus } from "@twiggy/shared-types";
import { getOrderSimulatorIntervalMs } from "../../config/constants.js";
import { ConflictError } from "../../common/app-error.js";
import { logger } from "../../utils/logger.js";
import { SIMULATOR_NEXT_STATUS } from "./order.rules.js";
import { OrderLifecycleService } from "./order-lifecycle.service.js";

export interface SimulatorTickResult {
  checked: number;
  advanced: number;
  skippedDueToConflict: number;
}

/**
 * Restart-safe, PostgreSQL-backed order lifecycle simulator.
 *
 * Advances due orders persisted in PostgreSQL through:
 *   PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
 *
 * Never relies on in-memory order state or untracked setTimeout chains.
 * Safe for concurrent workers: each transition uses conditional status checks inside a
 * Serializable transaction, so duplicates become harmless ORDER_STATUS_CONFLICT skips.
 */
export class OrderSimulatorService {
  private readonly lifecycleService: OrderLifecycleService;
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: {
      intervalMs?: number;
      stepDelayMs?: number;
      batchSize?: number;
    } = {},
  ) {
    this.lifecycleService = new OrderLifecycleService(prisma);
  }

  async tickDueOrders(now: Date = new Date()): Promise<SimulatorTickResult> {
    const batchSize = this.options.batchSize ?? 50;
    const stepDelayMs = this.options.stepDelayMs ?? getOrderSimulatorIntervalMs();

    const dueOrders = await this.prisma.order.findMany({
      where: {
        status: { in: ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"] },
        nextTransitionAt: { lte: now },
      },
      select: { id: true, status: true },
      orderBy: { nextTransitionAt: "asc" },
      take: batchSize,
    });

    let advanced = 0;
    let skippedDueToConflict = 0;

    for (const order of dueOrders) {
      const nextStatus: OrderStatus | undefined = SIMULATOR_NEXT_STATUS[order.status];
      if (!nextStatus) {
        continue;
      }

      try {
        await this.lifecycleService.transitionOrder({
          orderId: order.id,
          expectedFromStatus: order.status,
          toStatus: nextStatus,
          actor: nextStatus === "ACCEPTED" ? "restaurant" : "simulator",
          reason:
            nextStatus === "ACCEPTED"
              ? "Auto-accepted by simulator"
              : `Simulated transition to ${nextStatus}`,
          stepDelayMs,
          now,
        });
        advanced += 1;
      } catch (error) {
        if (error instanceof ConflictError) {
          skippedDueToConflict += 1;
        } else {
          logger.error("Order simulator failed to advance order", {
            orderId: order.id,
            fromStatus: order.status,
            toStatus: nextStatus,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }

    return {
      checked: dueOrders.length,
      advanced,
      skippedDueToConflict,
    };
  }

  start(): void {
    if (this.timer) {
      return;
    }
    const intervalMs = this.options.intervalMs ?? getOrderSimulatorIntervalMs();
    this.timer = setInterval(() => {
      if (this.isTicking) {
        return;
      }
      this.isTicking = true;
      this.tickDueOrders()
        .catch((error) => {
          logger.error("Order simulator tick error", {
            error: error instanceof Error ? error.message : String(error),
          });
        })
        .finally(() => {
          this.isTicking = false;
        });
    }, intervalMs);
    this.timer.unref();
    logger.info("Order simulator worker started", { intervalMs });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
      logger.info("Order simulator worker stopped");
    }
  }
}
