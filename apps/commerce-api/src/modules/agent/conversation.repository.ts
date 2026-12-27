import { Prisma, type PrismaClient } from "@prisma/client";
import {
  createEmptyConversationContext,
  type AppendMessageInput,
  type ConversationStore,
  type StoredConversationRecord,
} from "@twiggy/agent-core";
import type {
  AgentConversationContext,
  AgentConversationMessageView,
  AgentConversationSummary,
  AgentToolCallTrace,
  AgentTurnMetrics,
} from "@twiggy/shared-types";
import { ConflictError, NotFoundError } from "../../common/app-error.js";
import { mapPrismaError } from "../../repositories/catalog.repository.js";

function parseContextJson(raw: Prisma.JsonValue): AgentConversationContext {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return createEmptyConversationContext();
  }
  const base = createEmptyConversationContext();
  const obj = raw as Partial<AgentConversationContext>;
  return {
    activeRestaurantSourceId:
      typeof obj.activeRestaurantSourceId === "string" ? obj.activeRestaurantSourceId : null,
    lastRestaurants: Array.isArray(obj.lastRestaurants)
      ? obj.lastRestaurants
      : base.lastRestaurants,
    lastDishes: Array.isArray(obj.lastDishes) ? obj.lastDishes : base.lastDishes,
    lastReferencedDishSourceId:
      typeof obj.lastReferencedDishSourceId === "string" ? obj.lastReferencedDishSourceId : null,
    conversationalBudget:
      typeof obj.conversationalBudget === "number" ? obj.conversationalBudget : null,
    conversationalSpicePreference:
      typeof obj.conversationalSpicePreference === "string"
        ? (obj.conversationalSpicePreference as AgentConversationContext["conversationalSpicePreference"])
        : null,
    conversationalMaxRating:
      typeof obj.conversationalMaxRating === "number" ? obj.conversationalMaxRating : null,
    conversationalMaxRatingExclusive: obj.conversationalMaxRatingExclusive === true,
    conversationalAllergens: Array.isArray(obj.conversationalAllergens)
      ? obj.conversationalAllergens
      : [],
    activeOrderIds: Array.isArray(obj.activeOrderIds) ? obj.activeOrderIds : [],
    lastOrderId: typeof obj.lastOrderId === "string" ? obj.lastOrderId : null,
    pendingClarification: obj.pendingClarification ?? null,
    pendingConfirmation: obj.pendingConfirmation ?? null,
  };
}

function mapConversationRow(row: {
  id: string;
  userId: string;
  status: "ACTIVE" | "CLOSED";
  activeRestaurantSourceId: string | null;
  activeOrderId: string | null;
  contextJson: Prisma.JsonValue;
  createdAt: Date;
  updatedAt: Date;
}): StoredConversationRecord {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status,
    activeRestaurantSourceId: row.activeRestaurantSourceId,
    activeOrderId: row.activeOrderId,
    context: parseContextJson(row.contextJson),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export class PrismaConversationStore implements ConversationStore {
  constructor(private readonly prisma: PrismaClient) {}

  async createConversation(userId: string): Promise<StoredConversationRecord> {
    try {
      const empty = createEmptyConversationContext();
      const row = await this.prisma.conversation.create({
        data: {
          userId,
          status: "ACTIVE",
          contextJson: empty as unknown as Prisma.InputJsonValue,
        },
      });
      return mapConversationRow(row);
    } catch (error) {
      throw mapPrismaError(error, "creating conversation");
    }
  }

  async getConversation(
    userId: string,
    conversationId: string,
  ): Promise<StoredConversationRecord | null> {
    try {
      const row = await this.prisma.conversation.findFirst({
        where: { id: conversationId, userId },
      });
      return row ? mapConversationRow(row) : null;
    } catch (error) {
      throw mapPrismaError(error, "loading conversation");
    }
  }

  async listConversations(userId: string): Promise<AgentConversationSummary[]> {
    try {
      const rows = await this.prisma.conversation.findMany({
        where: { userId },
        orderBy: { updatedAt: "desc" },
        take: 50,
      });
      return rows.map((row) => ({
        id: row.id,
        status: row.status,
        activeRestaurantSourceId: row.activeRestaurantSourceId,
        activeOrderId: row.activeOrderId,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
      }));
    } catch (error) {
      throw mapPrismaError(error, "listing conversations");
    }
  }

  async updateConversationContext(
    userId: string,
    conversationId: string,
    context: AgentConversationContext,
    expectedUpdatedAt?: string,
  ): Promise<StoredConversationRecord> {
    try {
      const updated = await this.prisma.conversation.updateMany({
        where: {
          id: conversationId,
          userId,
          ...(expectedUpdatedAt ? { updatedAt: new Date(expectedUpdatedAt) } : {}),
        },
        data: {
          activeRestaurantSourceId: context.activeRestaurantSourceId,
          activeOrderId: context.lastOrderId,
          contextJson: context as unknown as Prisma.InputJsonValue,
        },
      });
      if (updated.count !== 1) {
        const exists = await this.prisma.conversation.findFirst({
          where: { id: conversationId, userId },
          select: { id: true },
        });
        if (!exists) {
          throw new NotFoundError("Conversation not found");
        }
        throw new ConflictError(
          "Conversation was updated concurrently by another request. Please retry.",
          { conversationId },
          "CONVERSATION_CONFLICT",
        );
      }
      const row = await this.prisma.conversation.findFirstOrThrow({
        where: { id: conversationId, userId },
      });
      return mapConversationRow(row);
    } catch (error) {
      throw mapPrismaError(error, "updating conversation context");
    }
  }

  async appendMessage(input: AppendMessageInput): Promise<AgentConversationMessageView> {
    try {
      const row = await this.prisma.conversationMessage.create({
        data: {
          conversationId: input.conversationId,
          role: input.role,
          content: input.content,
          status: input.status,
          toolTraceJson: (input.toolTrace ?? []) as unknown as Prisma.InputJsonValue,
          metadataJson: input.metadata
            ? (input.metadata as unknown as Prisma.InputJsonValue)
            : Prisma.JsonNull,
        },
      });
      return {
        id: row.id,
        conversationId: row.conversationId,
        role: row.role,
        content: row.content,
        status: row.status,
        toolTrace: Array.isArray(row.toolTraceJson)
          ? (row.toolTraceJson as unknown as AgentToolCallTrace[])
          : [],
        metadata:
          row.metadataJson && typeof row.metadataJson === "object"
            ? (row.metadataJson as unknown as AgentTurnMetrics)
            : null,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (error) {
      throw mapPrismaError(error, "appending conversation message");
    }
  }

  async listMessages(
    userId: string,
    conversationId: string,
  ): Promise<AgentConversationMessageView[]> {
    try {
      const conv = await this.prisma.conversation.findFirst({
        where: { id: conversationId, userId },
        select: { id: true },
      });
      if (!conv) {
        throw new NotFoundError("Conversation not found");
      }
      const rows = await this.prisma.conversationMessage.findMany({
        where: { conversationId: conv.id },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      });
      return rows.map((row) => ({
        id: row.id,
        conversationId: row.conversationId,
        role: row.role,
        content: row.content,
        status: row.status,
        toolTrace: Array.isArray(row.toolTraceJson)
          ? (row.toolTraceJson as unknown as AgentToolCallTrace[])
          : [],
        metadata:
          row.metadataJson && typeof row.metadataJson === "object"
            ? (row.metadataJson as unknown as AgentTurnMetrics)
            : null,
        createdAt: row.createdAt.toISOString(),
      }));
    } catch (error) {
      throw mapPrismaError(error, "listing conversation messages");
    }
  }
}
