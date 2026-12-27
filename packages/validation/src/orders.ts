import { z } from "zod";
import { orderStatusSchema } from "./common.js";

export const placeOrderRequestSchema = z
  .object({
    confirmationId: z.string().trim().min(1, "confirmationId is required").max(256),
    highValueAcknowledged: z.boolean().optional(),
  })
  .strict();

export type PlaceOrderRequest = z.infer<typeof placeOrderRequestSchema>;

export const cancelOrderRequestSchema = z
  .object({
    reason: z.string().trim().min(1).max(300).optional(),
  })
  .strict();

export type CancelOrderRequest = z.infer<typeof cancelOrderRequestSchema>;

export const orderIdParamSchema = z.object({
  orderId: z.string().trim().min(1).max(64),
});

export const listOrdersQuerySchema = z
  .object({
    status: orderStatusSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
    sortOrder: z.enum(["asc", "desc"]).default("desc"),
  })
  .strict();

export type ListOrdersQuery = z.infer<typeof listOrdersQuerySchema>;
