import { Router, type Router as ExpressRouter } from "express";
import {
  cancelOrderRequestSchema,
  listOrdersQuerySchema,
  orderIdParamSchema,
  placeOrderRequestSchema,
  type ListOrdersQuery,
} from "@twiggy/validation";
import { STREAM_PROTOCOL_VERSION, type OrderStreamEvent } from "@twiggy/shared-types";
import { sendError, sendPaginatedSuccess, sendSuccess } from "../common/api-response.js";
import { acquireUserSseSlot, openSseStream, releaseUserSseSlot } from "../common/sse.js";
import { getPrismaClient } from "../config/database.js";
import { getAuthContext, requireAuth } from "../middleware/auth.js";
import { validateRequest } from "../middleware/validate.js";
import { orderEventBus, TERMINAL_ORDER_STATUSES } from "../modules/orders/order-events.js";
import { OrdersService } from "../modules/orders/orders.service.js";

function createOrdersService(): OrdersService {
  return new OrdersService(getPrismaClient());
}

export const ordersRouter: ExpressRouter = Router();

ordersRouter.use(requireAuth);

ordersRouter.post("/preview", async (_req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const preview = await createOrdersService().previewOrder(auth.userId);
    sendSuccess(res, preview, 201);
  } catch (error) {
    next(error);
  }
});

ordersRouter.post(
  "/place",
  validateRequest({ body: placeOrderRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const order = await createOrdersService().placeOrder(
        auth.userId,
        req.body.confirmationId,
        req.body.highValueAcknowledged,
      );
      sendSuccess(res, order, 201);
    } catch (error) {
      next(error);
    }
  },
);

ordersRouter.get("/", validateRequest({ query: listOrdersQuerySchema }), async (req, res, next) => {
  try {
    const auth = getAuthContext(res);
    const query = req.query as unknown as ListOrdersQuery;
    const result = await createOrdersService().listOrders(auth.userId, query);
    sendPaginatedSuccess(res, result.items, result.pagination);
  } catch (error) {
    next(error);
  }
});

ordersRouter.get(
  "/:orderId",
  validateRequest({ params: orderIdParamSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const orderId = req.params.orderId ?? "";
      const order = await createOrdersService().getOrderDetail(auth.userId, orderId);
      sendSuccess(res, order);
    } catch (error) {
      next(error);
    }
  },
);

ordersRouter.get(
  "/:orderId/events",
  validateRequest({ params: orderIdParamSchema }),
  async (req, res, next) => {
    const auth = getAuthContext(res);
    const orderId = req.params.orderId ?? "";

    // Verify ownership strictly BEFORE opening an SSE stream (404 on missing/cross-user).
    let initialOrder;
    try {
      initialOrder = await createOrdersService().getOrderDetail(auth.userId, orderId);
    } catch (error) {
      next(error);
      return;
    }

    if (!acquireUserSseSlot(auth.userId)) {
      sendError(
        res,
        429,
        "SSE_CONNECTION_LIMIT",
        "Too many active live streams for your account. Close an existing tab and retry.",
      );
      return;
    }

    const sse = openSseStream(res);
    const sendOrderEvent = (event: OrderStreamEvent) => {
      if (!sse.isClosed()) {
        sse.send(event as unknown as { id: string; type: string; [key: string]: unknown });
      }
    };

    const nowIso = () => new Date().toISOString();
    sendOrderEvent({
      id: `${initialOrder.id}:connected:${initialOrder.status}:${initialOrder.updatedAt}`,
      version: STREAM_PROTOCOL_VERSION,
      type: "order.connected",
      timestamp: nowIso(),
      payload: {
        orderId: initialOrder.id,
        orderNumber: initialOrder.orderNumber,
        status: initialOrder.status,
        order: initialOrder,
      },
    });

    if (TERMINAL_ORDER_STATUSES.has(initialOrder.status)) {
      sendOrderEvent({
        id: `${initialOrder.id}:completed:${initialOrder.status}`,
        version: STREAM_PROTOCOL_VERSION,
        type: "order.completed",
        timestamp: nowIso(),
        payload: {
          orderId: initialOrder.id,
          orderNumber: initialOrder.orderNumber,
          finalStatus: initialOrder.status,
        },
      });
      releaseUserSseSlot(auth.userId);
      sse.end();
      return;
    }

    const seenEventIds = new Set<string>();
    let unsubscribe: (() => void) | null = null;
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) {
        return;
      }
      cleaned = true;
      res.off("close", cleanup);
      if (unsubscribe) {
        unsubscribe();
        unsubscribe = null;
      }
      releaseUserSseSlot(auth.userId);
      sse.end();
    };

    try {
      unsubscribe = orderEventBus.subscribe(initialOrder.id, auth.userId, (ev) => {
        if (seenEventIds.has(ev.eventId)) {
          return;
        }
        seenEventIds.add(ev.eventId);

        sendOrderEvent({
          id: ev.eventId,
          version: STREAM_PROTOCOL_VERSION,
          type: "order.status_changed",
          timestamp: nowIso(),
          payload: {
            orderId: ev.orderId,
            orderNumber: ev.orderNumber,
            fromStatus: ev.fromStatus,
            toStatus: ev.toStatus,
            actor: ev.actor,
            reason: ev.reason,
            updatedAt: ev.updatedAt,
          },
        });

        if (TERMINAL_ORDER_STATUSES.has(ev.toStatus)) {
          sendOrderEvent({
            id: `${ev.orderId}:completed:${ev.toStatus}`,
            version: STREAM_PROTOCOL_VERSION,
            type: "order.completed",
            timestamp: nowIso(),
            payload: {
              orderId: ev.orderId,
              orderNumber: ev.orderNumber,
              finalStatus: ev.toStatus,
            },
          });
          cleanup();
        }
      });
    } catch {
      sendOrderEvent({
        id: `${initialOrder.id}:error:limit`,
        version: STREAM_PROTOCOL_VERSION,
        type: "order.error",
        timestamp: nowIso(),
        payload: {
          orderId: initialOrder.id,
          code: "SUBSCRIBER_LIMIT_REACHED",
          message: "Too many live viewers for this order. Please use manual refresh.",
        },
      });
      cleanup();
      return;
    }

    res.on("close", cleanup);
  },
);

ordersRouter.get(
  "/:orderId/track",
  validateRequest({ params: orderIdParamSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const orderId = req.params.orderId ?? "";
      const tracking = await createOrdersService().trackOrder(auth.userId, orderId);
      sendSuccess(res, tracking);
    } catch (error) {
      next(error);
    }
  },
);

ordersRouter.post(
  "/:orderId/cancel",
  validateRequest({ params: orderIdParamSchema, body: cancelOrderRequestSchema }),
  async (req, res, next) => {
    try {
      const auth = getAuthContext(res);
      const orderId = req.params.orderId ?? "";
      const order = await createOrdersService().cancelOrder(auth.userId, orderId, req.body.reason);
      sendSuccess(res, order);
    } catch (error) {
      next(error);
    }
  },
);
