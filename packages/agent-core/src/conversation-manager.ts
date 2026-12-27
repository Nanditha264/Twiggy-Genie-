import type {
  AgentConversationContext,
  AgentConversationMessageView,
  AgentConversationPublicContext,
  AgentConversationStateView,
  AgentConversationSummary,
  AgentDishRef,
  AgentMessageStatus,
  AgentPendingConfirmationInternal,
  AgentPendingConfirmationSummary,
  AgentRestaurantRef,
  AgentToolCallTrace,
  AgentTurnMetrics,
} from "@twiggy/shared-types";

export function createEmptyConversationContext(): AgentConversationContext {
  return {
    activeRestaurantSourceId: null,
    lastRestaurants: [],
    lastDishes: [],
    lastReferencedDishSourceId: null,
    conversationalBudget: null,
    conversationalSpicePreference: null,
    conversationalMaxRating: null,
    conversationalMaxRatingExclusive: false,
    conversationalAllergens: [],
    activeOrderIds: [],
    lastOrderId: null,
    pendingClarification: null,
    pendingConfirmation: null,
  };
}

/**
 * Strips server-only `confirmationId` before exposing context in API responses or logs.
 */
export function toPublicConfirmationSummary(
  internal: AgentPendingConfirmationInternal | null,
): AgentPendingConfirmationSummary | null {
  if (!internal) {
    return null;
  }
  return {
    expiresAt: internal.expiresAt,
    total: internal.total,
    subtotal: internal.subtotal,
    currency: internal.currency,
    requiresAdditionalConfirmation: internal.requiresAdditionalConfirmation,
    highValueThreshold: internal.highValueThreshold,
    restaurantSourceId: internal.restaurantSourceId,
    restaurantName: internal.restaurantName,
    itemCount: internal.itemCount,
    preview: internal.preview,
    createdAt: internal.createdAt,
  };
}

export function toPublicConversationContext(
  context: AgentConversationContext,
): AgentConversationPublicContext {
  return {
    activeRestaurantSourceId: context.activeRestaurantSourceId,
    lastRestaurants: context.lastRestaurants,
    lastDishes: context.lastDishes,
    lastReferencedDishSourceId: context.lastReferencedDishSourceId,
    conversationalBudget: context.conversationalBudget,
    conversationalSpicePreference: context.conversationalSpicePreference,
    conversationalMaxRating: context.conversationalMaxRating,
    conversationalMaxRatingExclusive: context.conversationalMaxRatingExclusive,
    conversationalAllergens: context.conversationalAllergens,
    activeOrderIds: context.activeOrderIds,
    lastOrderId: context.lastOrderId,
    pendingClarification: context.pendingClarification,
    pendingConfirmation: toPublicConfirmationSummary(context.pendingConfirmation),
  };
}

const ORDINAL_WORDS: Record<string, number> = {
  first: 1,
  "1st": 1,
  second: 2,
  "2nd": 2,
  third: 3,
  "3rd": 3,
  fourth: 4,
  "4th": 4,
  fifth: 5,
  "5th": 5,
};

export function parseOrdinalFromText(text: string): number | null {
  const hashMatch = /#(\d{1,2})\b/.exec(text);
  if (hashMatch?.[1]) {
    const num = Number(hashMatch[1]);
    return num >= 1 ? num : null;
  }
  const lower = text.toLowerCase();
  for (const [word, ordinal] of Object.entries(ORDINAL_WORDS)) {
    if (new RegExp(`\\b${word}\\b`, "i").test(lower)) {
      return ordinal;
    }
  }
  return null;
}

export function resolveRestaurantReference(
  restaurants: readonly AgentRestaurantRef[],
  options: { reference?: string; ordinal?: number; message?: string },
): { match: AgentRestaurantRef | null; ambiguous: AgentRestaurantRef[] } {
  if (restaurants.length === 0) {
    return { match: null, ambiguous: [] };
  }

  if (options.reference) {
    const refTrim = options.reference.trim();
    const byId = restaurants.find((r) => r.sourceId.toLowerCase() === refTrim.toLowerCase());
    if (byId) {
      return { match: byId, ambiguous: [] };
    }
    const lowerRef = refTrim.toLowerCase();
    const exactName = restaurants.filter((r) => r.name.toLowerCase() === lowerRef);
    if (exactName.length === 1) {
      return { match: exactName[0]!, ambiguous: [] };
    }
    const partialName = restaurants.filter((r) => r.name.toLowerCase().includes(lowerRef));
    if (partialName.length === 1) {
      return { match: partialName[0]!, ambiguous: [] };
    }
    if (partialName.length > 1) {
      return { match: null, ambiguous: partialName };
    }
  }

  const ordinal =
    options.ordinal ?? (options.message ? parseOrdinalFromText(options.message) : null);
  if (ordinal !== null && ordinal >= 1 && ordinal <= restaurants.length) {
    return { match: restaurants[ordinal - 1]!, ambiguous: [] };
  }

  return { match: null, ambiguous: [] };
}

export function resolveDishReference(
  dishes: readonly AgentDishRef[],
  options: {
    reference?: string;
    lastReferencedDishSourceId?: string | null;
  },
): { match: AgentDishRef | null; ambiguous: AgentDishRef[] } {
  if (options.reference) {
    const ref = options.reference.trim().toLowerCase();
    const byId = dishes.find((d) => d.sourceId.toLowerCase() === ref);
    if (byId) {
      return { match: byId, ambiguous: [] };
    }
    const exact = dishes.filter((d) => d.name.toLowerCase() === ref);
    if (exact.length === 1) {
      return { match: exact[0]!, ambiguous: [] };
    }
    const partial = dishes.filter((d) => d.name.toLowerCase().includes(ref));
    if (partial.length === 1) {
      return { match: partial[0]!, ambiguous: [] };
    }
    if (partial.length > 1) {
      return { match: null, ambiguous: partial };
    }
    return { match: null, ambiguous: [] };
  }

  if (options.lastReferencedDishSourceId) {
    const last = dishes.find((d) => d.sourceId === options.lastReferencedDishSourceId);
    if (last) {
      return { match: last, ambiguous: [] };
    }
  }

  return { match: null, ambiguous: [] };
}

export interface StoredConversationRecord extends AgentConversationSummary {
  userId: string;
  context: AgentConversationContext;
}

export interface AppendMessageInput {
  conversationId: string;
  role: "user" | "assistant";
  content: string;
  status: AgentMessageStatus;
  toolTrace?: AgentToolCallTrace[];
  metadata?: AgentTurnMetrics | null;
}

export interface ConversationStore {
  createConversation(userId: string): Promise<StoredConversationRecord>;
  getConversation(userId: string, conversationId: string): Promise<StoredConversationRecord | null>;
  listConversations(userId: string): Promise<AgentConversationSummary[]>;
  updateConversationContext(
    userId: string,
    conversationId: string,
    context: AgentConversationContext,
    expectedUpdatedAt?: string,
  ): Promise<StoredConversationRecord>;
  appendMessage(input: AppendMessageInput): Promise<AgentConversationMessageView>;
  listMessages(userId: string, conversationId: string): Promise<AgentConversationMessageView[]>;
}

export function toConversationStateView(
  record: StoredConversationRecord,
): AgentConversationStateView {
  return {
    id: record.id,
    status: record.status,
    activeRestaurantSourceId: record.context.activeRestaurantSourceId,
    activeOrderId: record.context.lastOrderId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    context: toPublicConversationContext(record.context),
  };
}

/**
 * Pure in-memory conversation store for deterministic unit tests.
 */
export class InMemoryConversationStore implements ConversationStore {
  private readonly conversations = new Map<string, StoredConversationRecord>();
  private readonly messages = new Map<string, AgentConversationMessageView[]>();
  private seq = 0;

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  async createConversation(userId: string): Promise<StoredConversationRecord> {
    const now = new Date().toISOString();
    const record: StoredConversationRecord = {
      id: this.nextId("conv"),
      userId,
      status: "ACTIVE",
      activeRestaurantSourceId: null,
      activeOrderId: null,
      context: createEmptyConversationContext(),
      createdAt: now,
      updatedAt: now,
    };
    this.conversations.set(record.id, structuredClone(record));
    this.messages.set(record.id, []);
    return structuredClone(record);
  }

  async getConversation(
    userId: string,
    conversationId: string,
  ): Promise<StoredConversationRecord | null> {
    const found = this.conversations.get(conversationId);
    if (!found || found.userId !== userId) {
      return null;
    }
    return structuredClone(found);
  }

  async listConversations(userId: string): Promise<AgentConversationSummary[]> {
    return [...this.conversations.values()]
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((c) => ({
        id: c.id,
        status: c.status,
        activeRestaurantSourceId: c.context.activeRestaurantSourceId,
        activeOrderId: c.context.lastOrderId,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
      }));
  }

  async updateConversationContext(
    userId: string,
    conversationId: string,
    context: AgentConversationContext,
    expectedUpdatedAt?: string,
  ): Promise<StoredConversationRecord> {
    const existing = this.conversations.get(conversationId);
    if (!existing || existing.userId !== userId) {
      throw new Error("Conversation not found");
    }
    if (expectedUpdatedAt && existing.updatedAt !== expectedUpdatedAt) {
      throw new Error("CONVERSATION_CONFLICT");
    }
    const updated: StoredConversationRecord = {
      ...existing,
      activeRestaurantSourceId: context.activeRestaurantSourceId,
      activeOrderId: context.lastOrderId,
      context: structuredClone(context),
      updatedAt: new Date().toISOString(),
    };
    this.conversations.set(conversationId, updated);
    return structuredClone(updated);
  }

  async appendMessage(input: AppendMessageInput): Promise<AgentConversationMessageView> {
    const msg: AgentConversationMessageView = {
      id: this.nextId("msg"),
      conversationId: input.conversationId,
      role: input.role,
      content: input.content,
      status: input.status,
      toolTrace: input.toolTrace ?? [],
      metadata: input.metadata ?? null,
      createdAt: new Date().toISOString(),
    };
    const bucket = this.messages.get(input.conversationId) ?? [];
    bucket.push(msg);
    this.messages.set(input.conversationId, bucket);
    return structuredClone(msg);
  }

  async listMessages(
    userId: string,
    conversationId: string,
  ): Promise<AgentConversationMessageView[]> {
    const conv = this.conversations.get(conversationId);
    if (!conv || conv.userId !== userId) {
      return [];
    }
    return structuredClone(this.messages.get(conversationId) ?? []);
  }
}
