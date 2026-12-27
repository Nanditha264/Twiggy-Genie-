import { z } from "zod";
import {
  CHAT_STREAM_EVENT_TYPES,
  ORDER_STATUSES,
  ORDER_STREAM_EVENT_TYPES,
  REQUIRED_MCP_TOOLS,
  STREAM_PROTOCOL_VERSION,
} from "@twiggy/shared-types";

const baseEventFields = {
  id: z.string().min(1).max(200),
  version: z.literal(STREAM_PROTOCOL_VERSION),
  timestamp: z.string().datetime(),
};

const mcpToolNameSchema = z.enum(REQUIRED_MCP_TOOLS);
const orderStatusSchema = z.enum(ORDER_STATUSES);

export const chatStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...baseEventFields,
    type: z.literal("stream.started"),
    payload: z.object({
      conversationId: z.string().min(1),
      userMessageId: z.string().min(1),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("tool.started"),
    payload: z.object({
      conversationId: z.string().min(1),
      callId: z.string().min(1),
      toolName: mcpToolNameSchema,
      label: z.string().min(1),
      arguments: z.record(z.unknown()),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("tool.progress"),
    payload: z.object({
      conversationId: z.string().min(1),
      callId: z.string().min(1),
      toolName: mcpToolNameSchema,
      label: z.string().min(1),
      message: z.string().min(1),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("tool.completed"),
    payload: z.object({
      conversationId: z.string().min(1),
      callId: z.string().min(1),
      toolName: mcpToolNameSchema,
      label: z.string().min(1),
      durationMs: z.number().nonnegative(),
      summary: z.string().min(1),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("tool.failed"),
    payload: z.object({
      conversationId: z.string().min(1),
      callId: z.string().min(1),
      toolName: mcpToolNameSchema,
      label: z.string().min(1),
      durationMs: z.number().nonnegative(),
      errorCode: z.string().min(1),
      message: z.string().min(1),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("assistant.delta"),
    payload: z.object({
      conversationId: z.string().min(1),
      delta: z.string(),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("assistant.completed"),
    payload: z
      .object({
        conversationId: z.string().min(1),
        userMessageId: z.string().min(1),
        assistantMessageId: z.string().min(1),
        assistantResponse: z.string(),
        status: z.enum(["COMPLETED", "CLARIFICATION_REQUIRED", "CONFIRMATION_REQUIRED", "ERROR"]),
        intent: z.record(z.unknown()).nullable(),
        toolTrace: z.array(z.record(z.unknown())),
        pendingClarification: z.record(z.unknown()).nullable(),
        pendingConfirmation: z.record(z.unknown()).nullable(),
        metadata: z.record(z.unknown()),
      })
      .passthrough(),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("stream.error"),
    payload: z.object({
      conversationId: z.string().min(1),
      code: z.string().min(1),
      message: z.string().min(1),
      retryable: z.boolean(),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("stream.cancelled"),
    payload: z.object({
      conversationId: z.string().min(1),
      reason: z.string().min(1),
    }),
  }),
]);

export const orderStreamEventSchema = z.discriminatedUnion("type", [
  z.object({
    ...baseEventFields,
    type: z.literal("order.connected"),
    payload: z.object({
      orderId: z.string().min(1),
      orderNumber: z.string().min(1),
      status: orderStatusSchema,
      order: z.record(z.unknown()),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("order.status_changed"),
    payload: z.object({
      orderId: z.string().min(1),
      orderNumber: z.string().min(1),
      fromStatus: orderStatusSchema.nullable(),
      toStatus: orderStatusSchema,
      actor: z.string().min(1),
      reason: z.string().nullable(),
      updatedAt: z.string().min(1),
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("order.completed"),
    payload: z.object({
      orderId: z.string().min(1),
      orderNumber: z.string().min(1),
      finalStatus: orderStatusSchema,
    }),
  }),
  z.object({
    ...baseEventFields,
    type: z.literal("order.error"),
    payload: z.object({
      orderId: z.string().min(1),
      code: z.string().min(1),
      message: z.string().min(1),
    }),
  }),
]);

export { CHAT_STREAM_EVENT_TYPES, ORDER_STREAM_EVENT_TYPES };

const SENSITIVE_KEY_PATTERN =
  /^(?:confirmationid|confirmation_id|token|accesstoken|refreshtoken|jwt|secret|password|passwordhash|authorization|apikey|api_key)$/i;

/**
 * Recursively strips any sensitive keys before SSE serialization.
 */
export function redactSensitiveStreamData(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(redactSensitiveStreamData);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSensitiveStreamData(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * Serializes a single SSE event safely (UTF-8, single JSON data line so embedded
 * newlines inside strings cannot break SSE framing).
 */
export function formatSseEvent(event: {
  id: string;
  type: string;
  [key: string]: unknown;
}): string {
  const safeId = event.id.replace(/[\r\n]/g, "");
  const safeType = event.type.replace(/[\r\n]/g, "");
  const json = JSON.stringify(redactSensitiveStreamData(event));
  return `id: ${safeId}\nevent: ${safeType}\ndata: ${json}\n\n`;
}

export function formatSseComment(comment: string): string {
  const safe = comment.replace(/[\r\n]/g, " ");
  return `: ${safe}\n\n`;
}
