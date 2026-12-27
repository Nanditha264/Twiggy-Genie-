import type { DietType } from "./domain.js";
import type { McpToolName } from "./mcp.js";
import type { OrderPreviewResponse } from "./orders.js";

export const AGENT_INTENT_TYPES = [
  "SEARCH_RESTAURANTS",
  "SEARCH_DISHES",
  "GET_MENU",
  "ADD_TO_CART",
  "MODIFY_CART",
  "VIEW_CART",
  "PREVIEW_ORDER",
  "PLACE_ORDER",
  "TRACK_ORDER",
  "CANCEL_ORDER",
  "CLARIFICATION_REQUIRED",
  "GENERAL_FOOD_QUERY",
] as const;

export type AgentIntentType = (typeof AGENT_INTENT_TYPES)[number];

export type SpicePreference = "none" | "mild" | "medium" | "spicy" | "very_spicy";

export type BudgetScope = "per_item" | "total" | "unspecified";

export interface ExtractedIntent {
  intentType: AgentIntentType;
  confidence: number;
  city?: string;
  locality?: string;
  diet?: DietType;
  allergens: string[];
  uncertainAllergens: string[];
  maxBudget?: number;
  budgetScope: BudgetScope;
  explicitBudgetOverride: boolean;
  cuisine?: string;
  spicePreference?: SpicePreference;
  dishCategory?: string;
  keywords: string[];
  jainPreference?: boolean;
  minRating?: number;
  maxRating?: number;
  maxRatingExclusive?: boolean;
  maxEta?: number;
  restaurantReference?: string;
  restaurantOrdinal?: number;
  dishReference?: string;
  replacementHint?: string;
  quantity?: number;
  orderReference?: string;
  highValueAcknowledged?: boolean;
  explicitOrderApproval?: boolean;
  clarificationQuestion?: string;
  missingInformation: string[];
}

export type AgentMessageStatus =
  "COMPLETED" | "CLARIFICATION_REQUIRED" | "CONFIRMATION_REQUIRED" | "ERROR";

export interface AgentUsageMetadata {
  promptTokens?: number;
  candidatesTokens?: number;
  totalTokens?: number;
}

export interface AgentToolCallTrace {
  toolName: McpToolName;
  arguments: Record<string, unknown>;
  startedAt: string;
  durationMs: number;
  success: boolean;
  errorCode?: string;
  summary?: string;
}

export interface AgentRestaurantRef {
  sourceId: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  isOpen: boolean;
  etaMinutes?: number;
}

export interface AgentDishRef {
  sourceId: string;
  restaurantSourceId: string;
  name: string;
  price: number;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: string[];
}

export interface AgentPendingClarification {
  question: string;
  reason: string;
  options?: string[];
  createdAt: string;
}

/**
 * Server-stored confirmation context. `confirmationId` stays server-side and is
 * stripped from public API summaries/logs.
 */
export interface AgentPendingConfirmationInternal {
  confirmationId: string;
  expiresAt: string;
  total: number;
  subtotal: number;
  currency: "INR";
  requiresAdditionalConfirmation: boolean;
  highValueThreshold: number;
  restaurantSourceId: string;
  restaurantName: string;
  itemCount: number;
  preview: OrderPreviewResponse["orderPreview"];
  createdAt: string;
}

export interface AgentPendingConfirmationSummary {
  expiresAt: string;
  total: number;
  subtotal: number;
  currency: "INR";
  requiresAdditionalConfirmation: boolean;
  highValueThreshold: number;
  restaurantSourceId: string;
  restaurantName: string;
  itemCount: number;
  preview: OrderPreviewResponse["orderPreview"];
  createdAt: string;
}

export interface AgentConversationContext {
  activeRestaurantSourceId: string | null;
  lastRestaurants: AgentRestaurantRef[];
  lastDishes: AgentDishRef[];
  lastReferencedDishSourceId: string | null;
  conversationalBudget: number | null;
  conversationalSpicePreference: SpicePreference | null;
  conversationalMaxRating: number | null;
  conversationalMaxRatingExclusive: boolean;
  conversationalAllergens: string[];
  activeOrderIds: string[];
  lastOrderId: string | null;
  pendingClarification: AgentPendingClarification | null;
  pendingConfirmation: AgentPendingConfirmationInternal | null;
}

export interface AgentConversationPublicContext {
  activeRestaurantSourceId: string | null;
  lastRestaurants: AgentRestaurantRef[];
  lastDishes: AgentDishRef[];
  lastReferencedDishSourceId: string | null;
  conversationalBudget: number | null;
  conversationalSpicePreference: SpicePreference | null;
  conversationalMaxRating: number | null;
  conversationalMaxRatingExclusive: boolean;
  conversationalAllergens: string[];
  activeOrderIds: string[];
  lastOrderId: string | null;
  pendingClarification: AgentPendingClarification | null;
  pendingConfirmation: AgentPendingConfirmationSummary | null;
}

export interface AgentTurnMetrics {
  geminiRequestCount: number;
  geminiLatencyMs: number;
  toolCallCount: number;
  totalToolLatencyMs: number;
  invalidResponseCount: number;
  failedModelRequests: number;
  turnDurationMs: number;
  usage: AgentUsageMetadata;
}

export interface AgentConversationMessageView {
  id: string;
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status: AgentMessageStatus;
  toolTrace: AgentToolCallTrace[];
  metadata: AgentTurnMetrics | null;
  createdAt: string;
}

export interface AgentConversationSummary {
  id: string;
  status: "ACTIVE" | "CLOSED";
  activeRestaurantSourceId: string | null;
  activeOrderId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentConversationStateView extends AgentConversationSummary {
  context: AgentConversationPublicContext;
}

export interface AgentMessageResponse {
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
