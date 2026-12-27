import type { PrismaClient } from "@prisma/client";
import {
  AgentOrchestrator,
  GeminiProvider,
  TwiggyMcpClientAdapter,
  loadAgentConfig,
  loadGeminiConfig,
  toConversationStateView,
  toPublicConfirmationSummary,
  type LlmProvider,
  type McpToolClient,
  type OrchestratorStreamEvent,
} from "@twiggy/agent-core";
import {
  STREAM_PROTOCOL_VERSION,
  type AgentConversationMessageView,
  type AgentConversationStateView,
  type AgentConversationSummary,
  type AgentMessageResponse,
  type ChatStreamEvent,
} from "@twiggy/shared-types";
import { NotFoundError } from "../../common/app-error.js";
import { UserRepository } from "../../repositories/user.repository.js";
import { logger } from "../../utils/logger.js";
import { CartService } from "../cart/cart.service.js";
import { PrismaConversationStore } from "./conversation.repository.js";

export interface AgentServiceOptions {
  llmProvider?: LlmProvider;
  mcpClientFactory?: (bearerToken: string) => McpToolClient;
  maxToolCallsPerTurn?: number;
}

/**
 * Coordinates user-scoped persistent conversations with `AgentOrchestrator`
 * and the official Twiggy MCP Streamable HTTP client.
 *
 * Security:
 * - Never exposes raw JWTs or confirmation IDs in conversation messages or API responses.
 * - Never lets Gemini directly access Prisma or mutate commerce records.
 */
export class AgentService {
  private readonly conversationStore: PrismaConversationStore;
  private readonly userRepository: UserRepository;
  private readonly cartService: CartService;
  private readonly llmProvider: LlmProvider;
  private readonly mcpClientFactory: (bearerToken: string) => McpToolClient;
  private readonly maxToolCallsPerTurn: number;

  constructor(prisma: PrismaClient, options: AgentServiceOptions = {}) {
    const agentConfig = loadAgentConfig();
    this.conversationStore = new PrismaConversationStore(prisma);
    this.userRepository = new UserRepository(prisma);
    this.cartService = new CartService(prisma);
    this.llmProvider =
      options.llmProvider ??
      new GeminiProvider(loadGeminiConfig(), {
        onEvent(event) {
          logger.info("Gemini provider event", {
            type: event.type,
            model: event.model,
            attempt: event.attempt,
            ...(event.fallbackFrom ? { fallbackFrom: event.fallbackFrom } : {}),
            ...(event.errorCode ? { errorCode: event.errorCode } : {}),
            latencyMs: event.latencyMs,
          });
        },
      });
    this.maxToolCallsPerTurn = options.maxToolCallsPerTurn ?? agentConfig.maxToolCallsPerTurn;
    this.mcpClientFactory =
      options.mcpClientFactory ??
      ((bearerToken: string) =>
        new TwiggyMcpClientAdapter({
          serverUrl: agentConfig.mcpServerUrl,
          bearerToken,
        }));
  }

  async createConversation(userId: string): Promise<AgentConversationStateView> {
    const record = await this.conversationStore.createConversation(userId);
    return toConversationStateView(record);
  }

  async listConversations(userId: string): Promise<AgentConversationSummary[]> {
    return this.conversationStore.listConversations(userId);
  }

  async getConversationState(
    userId: string,
    conversationId: string,
  ): Promise<AgentConversationStateView> {
    const record = await this.conversationStore.getConversation(userId, conversationId);
    if (!record) {
      throw new NotFoundError("Conversation not found");
    }
    return toConversationStateView(record);
  }

  async listMessages(
    userId: string,
    conversationId: string,
  ): Promise<AgentConversationMessageView[]> {
    return this.conversationStore.listMessages(userId, conversationId);
  }

  async sendMessage(params: {
    userId: string;
    bearerToken: string;
    conversationId: string;
    message: string;
  }): Promise<AgentMessageResponse> {
    const conversation = await this.conversationStore.getConversation(
      params.userId,
      params.conversationId,
    );
    if (!conversation) {
      throw new NotFoundError("Conversation not found");
    }

    const userProfile = await this.userRepository.findProfileById(params.userId);
    if (!userProfile) {
      throw new NotFoundError("Authenticated user profile not found");
    }

    const userMsg = await this.conversationStore.appendMessage({
      conversationId: conversation.id,
      role: "user",
      content: params.message,
      status: "COMPLETED",
    });

    const mcpClient = this.mcpClientFactory(params.bearerToken);
    const orchestrator = new AgentOrchestrator(this.llmProvider, this.maxToolCallsPerTurn);

    try {
      const turn = await orchestrator.runTurn({
        message: params.message,
        userProfile: {
          city: userProfile.city,
          diet: userProfile.diet,
          allergens: userProfile.allergens,
          defaultBudget: userProfile.defaultBudget,
        },
        context: conversation.context,
        mcpClient,
        maxToolCalls: this.maxToolCallsPerTurn,
        replaceCartItem: (oldItemId, newDishId, quantity) =>
          this.cartService.replaceItem(params.userId, oldItemId, newDishId, quantity),
      });

      await this.conversationStore.updateConversationContext(
        params.userId,
        conversation.id,
        turn.context,
        conversation.updatedAt,
      );

      const assistantMsg = await this.conversationStore.appendMessage({
        conversationId: conversation.id,
        role: "assistant",
        content: turn.assistantResponse,
        status: turn.status,
        toolTrace: turn.toolTrace,
        metadata: turn.metadata,
      });

      return {
        conversationId: conversation.id,
        userMessageId: userMsg.id,
        assistantMessageId: assistantMsg.id,
        assistantResponse: turn.assistantResponse,
        status: turn.status,
        intent: turn.intent,
        toolTrace: turn.toolTrace,
        pendingClarification: turn.pendingClarification,
        pendingConfirmation: toPublicConfirmationSummary(turn.context.pendingConfirmation),
        metadata: turn.metadata,
      };
    } finally {
      await mcpClient.close();
    }
  }

  /**
   * Streaming variant of `sendMessage` emitting typed SSE events backed by the
   * exact same `AgentOrchestrator`, MCP client, and safety policy.
   */
  async streamMessage(params: {
    userId: string;
    bearerToken: string;
    conversationId: string;
    message: string;
    signal?: AbortSignal;
    onEvent: (event: ChatStreamEvent) => void;
  }): Promise<void> {
    const conversation = await this.conversationStore.getConversation(
      params.userId,
      params.conversationId,
    );
    if (!conversation) {
      throw new NotFoundError("Conversation not found");
    }

    const userProfile = await this.userRepository.findProfileById(params.userId);
    if (!userProfile) {
      throw new NotFoundError("Authenticated user profile not found");
    }

    let seq = 0;
    let deltaCount = 0;
    let firstDeltaAtMs: number | null = null;
    const streamStartedAtMs = Date.now();
    const nextId = () => `${conversation.id}:${++seq}`;
    const nowIso = () => new Date().toISOString();

    const userMsg = await this.conversationStore.appendMessage({
      conversationId: conversation.id,
      role: "user",
      content: params.message,
      status: "COMPLETED",
    });

    params.onEvent({
      id: nextId(),
      version: STREAM_PROTOCOL_VERSION,
      type: "stream.started",
      timestamp: nowIso(),
      payload: {
        conversationId: conversation.id,
        userMessageId: userMsg.id,
      },
    });

    if (params.signal?.aborted) {
      params.onEvent({
        id: nextId(),
        version: STREAM_PROTOCOL_VERSION,
        type: "stream.cancelled",
        timestamp: nowIso(),
        payload: {
          conversationId: conversation.id,
          reason: "Cancelled by client before processing started",
        },
      });
      return;
    }

    const mcpClient = this.mcpClientFactory(params.bearerToken);
    const orchestrator = new AgentOrchestrator(this.llmProvider, this.maxToolCallsPerTurn);

    const handleOrchestratorEvent = (ev: OrchestratorStreamEvent) => {
      if (params.signal?.aborted) {
        return;
      }
      if (ev.type === "tool.started") {
        params.onEvent({
          id: nextId(),
          version: STREAM_PROTOCOL_VERSION,
          type: "tool.started",
          timestamp: nowIso(),
          payload: {
            conversationId: conversation.id,
            callId: ev.callId,
            toolName: ev.toolName,
            label: ev.label,
            arguments: ev.arguments,
          },
        });
      } else if (ev.type === "tool.completed") {
        params.onEvent({
          id: nextId(),
          version: STREAM_PROTOCOL_VERSION,
          type: "tool.completed",
          timestamp: nowIso(),
          payload: {
            conversationId: conversation.id,
            callId: ev.callId,
            toolName: ev.toolName,
            label: ev.label,
            durationMs: ev.durationMs,
            summary: ev.summary,
          },
        });
      } else if (ev.type === "tool.failed") {
        params.onEvent({
          id: nextId(),
          version: STREAM_PROTOCOL_VERSION,
          type: "tool.failed",
          timestamp: nowIso(),
          payload: {
            conversationId: conversation.id,
            callId: ev.callId,
            toolName: ev.toolName,
            label: ev.label,
            durationMs: ev.durationMs,
            errorCode: ev.errorCode,
            message: ev.message,
          },
        });
      } else if (ev.type === "assistant.delta") {
        deltaCount += 1;
        if (firstDeltaAtMs === null) {
          firstDeltaAtMs = Date.now();
        }
        params.onEvent({
          id: nextId(),
          version: STREAM_PROTOCOL_VERSION,
          type: "assistant.delta",
          timestamp: nowIso(),
          payload: {
            conversationId: conversation.id,
            delta: ev.delta,
          },
        });
      }
    };

    try {
      const turn = await orchestrator.runTurn({
        message: params.message,
        userProfile: {
          city: userProfile.city,
          diet: userProfile.diet,
          allergens: userProfile.allergens,
          defaultBudget: userProfile.defaultBudget,
        },
        context: conversation.context,
        mcpClient,
        maxToolCalls: this.maxToolCallsPerTurn,
        signal: params.signal,
        onEvent: handleOrchestratorEvent,
        replaceCartItem: (oldItemId, newDishId, quantity) =>
          this.cartService.replaceItem(params.userId, oldItemId, newDishId, quantity),
      });

      if (turn.cancelled) {
        // Persist any completed tool mutations (e.g. if place_order finished before abort!)
        // so conversation context never loses authoritative backend state.
        if (turn.toolTrace.length > 0) {
          await this.conversationStore.updateConversationContext(
            params.userId,
            conversation.id,
            turn.context,
            conversation.updatedAt,
          );
        }
        params.onEvent({
          id: nextId(),
          version: STREAM_PROTOCOL_VERSION,
          type: "stream.cancelled",
          timestamp: nowIso(),
          payload: {
            conversationId: conversation.id,
            reason: "Generation stopped by user",
          },
        });
        return;
      }

      await this.conversationStore.updateConversationContext(
        params.userId,
        conversation.id,
        turn.context,
        conversation.updatedAt,
      );

      const assistantMsg = await this.conversationStore.appendMessage({
        conversationId: conversation.id,
        role: "assistant",
        content: turn.assistantResponse,
        status: turn.status,
        toolTrace: turn.toolTrace,
        metadata: turn.metadata,
      });

      const completedAtMs = Date.now();
      logger.info("Agent SSE stream completed", {
        conversationId: conversation.id,
        status: turn.status,
        deltaCount,
        firstDeltaBeforeComplete: firstDeltaAtMs !== null && firstDeltaAtMs <= completedAtMs,
        toolCount: turn.toolTrace.length,
        durationMs: completedAtMs - streamStartedAtMs,
      });

      params.onEvent({
        id: nextId(),
        version: STREAM_PROTOCOL_VERSION,
        type: "assistant.completed",
        timestamp: nowIso(),
        payload: {
          conversationId: conversation.id,
          userMessageId: userMsg.id,
          assistantMessageId: assistantMsg.id,
          assistantResponse: turn.assistantResponse,
          status: turn.status,
          intent: turn.intent,
          toolTrace: turn.toolTrace,
          pendingClarification: turn.pendingClarification,
          pendingConfirmation: toPublicConfirmationSummary(turn.context.pendingConfirmation),
          metadata: turn.metadata,
        },
      });
    } catch {
      params.onEvent({
        id: nextId(),
        version: STREAM_PROTOCOL_VERSION,
        type: "stream.error",
        timestamp: nowIso(),
        payload: {
          conversationId: conversation.id,
          code: "STREAM_INTERNAL_ERROR",
          message: "Unable to complete response stream. Please try again.",
          retryable: true,
        },
      });
    } finally {
      await mcpClient.close();
    }
  }
}
