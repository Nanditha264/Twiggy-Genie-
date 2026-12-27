import type {
  AgentMessageStatus,
  AgentPendingClarification,
  AgentPendingConfirmationSummary,
  AgentToolCallTrace,
  AgentTurnMetrics,
  ExtractedIntent,
} from "./agent.js";
import type { OrderStatus } from "./domain.js";
import type { OrderView } from "./orders.js";
import type { McpToolName } from "./mcp.js";

export const STREAM_PROTOCOL_VERSION = "1.0" as const;

export const CHAT_STREAM_EVENT_TYPES = [
  "stream.started",
  "tool.started",
  "tool.progress",
  "tool.completed",
  "tool.failed",
  "assistant.delta",
  "assistant.completed",
  "stream.error",
  "stream.cancelled",
] as const;

export type ChatStreamEventType = (typeof CHAT_STREAM_EVENT_TYPES)[number];

export interface StreamEventBase<TType extends string, TPayload> {
  id: string;
  version: typeof STREAM_PROTOCOL_VERSION;
  type: TType;
  timestamp: string;
  payload: TPayload;
}

export interface ChatStreamStartedPayload {
  conversationId: string;
  userMessageId: string;
}

export interface ChatToolStartedPayload {
  conversationId: string;
  callId: string;
  toolName: McpToolName;
  label: string;
  arguments: Record<string, unknown>;
}

export interface ChatToolProgressPayload {
  conversationId: string;
  callId: string;
  toolName: McpToolName;
  label: string;
  message: string;
}

export interface ChatToolCompletedPayload {
  conversationId: string;
  callId: string;
  toolName: McpToolName;
  label: string;
  durationMs: number;
  summary: string;
}

export interface ChatToolFailedPayload {
  conversationId: string;
  callId: string;
  toolName: McpToolName;
  label: string;
  durationMs: number;
  errorCode: string;
  message: string;
}

export interface ChatAssistantDeltaPayload {
  conversationId: string;
  delta: string;
}

export interface ChatAssistantCompletedPayload {
  conversationId: string;
  userMessageId: string;
  assistantMessageId: string;
  assistantResponse: string;
  status: AgentMessageStatus;
  intent: ExtractedIntent | null;
  toolTrace: AgentToolCallTrace[];
  pendingClarification: AgentPendingClarification | null;
  pendingConfirmation: AgentPendingConfirmationSummary | null;
  metadata: AgentTurnMetrics;
}

export interface ChatStreamErrorPayload {
  conversationId: string;
  code: string;
  message: string;
  retryable: boolean;
}

export interface ChatStreamCancelledPayload {
  conversationId: string;
  reason: string;
}

export type ChatStreamEvent =
  | StreamEventBase<"stream.started", ChatStreamStartedPayload>
  | StreamEventBase<"tool.started", ChatToolStartedPayload>
  | StreamEventBase<"tool.progress", ChatToolProgressPayload>
  | StreamEventBase<"tool.completed", ChatToolCompletedPayload>
  | StreamEventBase<"tool.failed", ChatToolFailedPayload>
  | StreamEventBase<"assistant.delta", ChatAssistantDeltaPayload>
  | StreamEventBase<"assistant.completed", ChatAssistantCompletedPayload>
  | StreamEventBase<"stream.error", ChatStreamErrorPayload>
  | StreamEventBase<"stream.cancelled", ChatStreamCancelledPayload>;

export const ORDER_STREAM_EVENT_TYPES = [
  "order.connected",
  "order.status_changed",
  "order.completed",
  "order.error",
] as const;

export type OrderStreamEventType = (typeof ORDER_STREAM_EVENT_TYPES)[number];

export interface OrderConnectedPayload {
  orderId: string;
  orderNumber: string;
  status: OrderStatus;
  order: OrderView;
}

export interface OrderStatusChangedPayload {
  orderId: string;
  orderNumber: string;
  fromStatus: OrderStatus | null;
  toStatus: OrderStatus;
  actor: string;
  reason: string | null;
  updatedAt: string;
}

export interface OrderCompletedPayload {
  orderId: string;
  orderNumber: string;
  finalStatus: OrderStatus;
}

export interface OrderErrorPayload {
  orderId: string;
  code: string;
  message: string;
}

export type OrderStreamEvent =
  | StreamEventBase<"order.connected", OrderConnectedPayload>
  | StreamEventBase<"order.status_changed", OrderStatusChangedPayload>
  | StreamEventBase<"order.completed", OrderCompletedPayload>
  | StreamEventBase<"order.error", OrderErrorPayload>;

export const TOOL_PROGRESS_LABELS: Record<McpToolName, string> = {
  search_restaurants: "Searching restaurants",
  get_menu: "Checking available menus",
  add_to_cart: "Updating your cart",
  view_cart: "Validating your cart",
  preview_order: "Preparing your order preview",
  place_order: "Placing your verified order",
  track_order: "Checking order status",
  cancel_order: "Cancelling your order",
};

export function getToolProgressLabel(toolName: McpToolName): string {
  return TOOL_PROGRESS_LABELS[toolName] ?? `Running ${toolName}`;
}
