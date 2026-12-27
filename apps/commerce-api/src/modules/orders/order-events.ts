import type { OrderStatus } from "@twiggy/shared-types";

export interface PersistedOrderTransitionEvent {
  eventId: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: string;
  reason: string | null;
  updatedAt: string;
}

type OrderEventListener = (event: PersistedOrderTransitionEvent) => void;

const MAX_LISTENERS_PER_ORDER = 20;

/**
 * Process-local post-commit order transition event bus.
 *
 * IMPORTANT DELIVERY SEMANTICS:
 * - Events are emitted ONLY after the owning PostgreSQL transaction commits.
 * - Because this bus is in-memory and process-local, it does NOT provide durable
 *   replay or multi-instance fan-out across restarts/replicas.
 * - Reconnecting clients MUST reconcile authoritative state via `GET /api/orders/:orderId`
 *   (and `order.connected` sends the authoritative DB snapshot on every new subscription).
 */
class OrderEventBus {
  private readonly listeners = new Map<string, Set<OrderEventListener>>();

  subscribe(orderId: string, userId: string, listener: OrderEventListener): () => void {
    let set = this.listeners.get(orderId);
    if (!set) {
      set = new Set();
      this.listeners.set(orderId, set);
    }
    if (set.size >= MAX_LISTENERS_PER_ORDER) {
      throw new Error("ORDER_EVENT_SUBSCRIBER_LIMIT_REACHED");
    }

    const scopedListener: OrderEventListener = (event) => {
      // Defense in depth: never deliver another user's transition event.
      if (event.userId === userId && event.orderId === orderId) {
        listener(event);
      }
    };

    set.add(scopedListener);

    return () => {
      const currentSet = this.listeners.get(orderId);
      if (!currentSet) {
        return;
      }
      currentSet.delete(scopedListener);
      if (currentSet.size === 0) {
        this.listeners.delete(orderId);
      }
    };
  }

  publish(event: PersistedOrderTransitionEvent): void {
    const set = this.listeners.get(event.orderId);
    if (!set || set.size === 0) {
      return;
    }
    for (const listener of [...set]) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber errors so one broken stream cannot affect other listeners.
      }
    }
  }

  getSubscriberCount(orderId?: string): number {
    if (orderId) {
      return this.listeners.get(orderId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.listeners.values()) {
      total += set.size;
    }
    return total;
  }

  clearAll(): void {
    this.listeners.clear();
  }
}

export const orderEventBus = new OrderEventBus();

export const TERMINAL_ORDER_STATUSES: ReadonlySet<OrderStatus> = new Set([
  "DELIVERED",
  "REJECTED",
  "CANCELLED",
]);
