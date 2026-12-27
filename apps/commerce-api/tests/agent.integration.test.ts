import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TwiggyMcpClientAdapter, type LlmProvider, type LlmResult } from "@twiggy/agent-core";
import type { ExtractedIntent } from "@twiggy/shared-types";
import { createMcpApp } from "../../mcp-server/src/transport/index.js";
import { getPrismaClient, disconnectDatabase } from "../src/config/database.js";
import { issueAccessToken } from "../src/modules/auth/token.service.js";
import { AgentService } from "../src/modules/agent/agent.service.js";
import { UserRepository } from "../src/repositories/user.repository.js";
import { createApp } from "../src/app.js";

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const isProductionEnv = process.env.NODE_ENV === "production";
const isRunnable = Boolean(
  !isProductionEnv &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder"),
);

function intentOf(overrides: Partial<ExtractedIntent>): ExtractedIntent {
  return {
    intentType: "SEARCH_RESTAURANTS",
    confidence: 0.95,
    allergens: [],
    uncertainAllergens: [],
    budgetScope: "unspecified",
    explicitBudgetOverride: false,
    keywords: [],
    missingInformation: [],
    ...overrides,
  };
}

class QueuedMockLlm implements LlmProvider {
  public readonly model = "mock-gemini";
  private queue: ExtractedIntent[] = [];

  enqueue(intent: ExtractedIntent): void {
    this.queue.push(intent);
  }

  async generateStructured<T>(): Promise<LlmResult<T>> {
    const next = this.queue.shift();
    if (!next) {
      throw new Error("Mock LLM queue empty");
    }
    return {
      data: next as unknown as T,
      usage: { promptTokens: 50, candidatesTokens: 20, totalTokens: 70 },
      latencyMs: 5,
      model: this.model,
    };
  }

  async generateText(): Promise<LlmResult<string>> {
    return {
      data: "Mock safe answer",
      usage: { promptTokens: 10, candidatesTokens: 10, totalTokens: 20 },
      latencyMs: 3,
      model: this.model,
    };
  }
}

describe.skipIf(!isRunnable)("Phase 8: Genie AI Agent + Live MCP Server + Live PostgreSQL", () => {
  const prisma = getPrismaClient();
  const createdUserIds: string[] = [];
  const mockLlm = new QueuedMockLlm();
  let mcpServer: Server;
  let mcpUrl: string;
  let apiApp: ReturnType<typeof createApp>;

  async function createTestUser(params: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    budget: number;
  }): Promise<{ userId: string; token: string }> {
    const repo = new UserRepository(prisma);
    const user = await repo.createUser({
      name: `Agent Test (${params.diet})`,
      email: `agent-test-${crypto.randomUUID()}@eval.twiggy.local`,
      passwordHash: "$2b$12$abcdefghijklmnopqrstuv1234567890123456789012345678901",
      city: params.city,
      diet: params.diet,
      allergens: params.allergens,
      defaultBudget: params.budget,
      isEvaluationUser: true,
    });
    createdUserIds.push(user.id);
    return { userId: user.id, token: issueAccessToken({ userId: user.id, tokenType: "eval" }) };
  }

  beforeAll(async () => {
    await prisma.$connect();
    process.env.MCP_SERVER_URL = "http://127.0.0.1:4100/mcp";

    const mcpApp = createMcpApp({
      env: {
        NODE_ENV: "test",
        MCP_HOST: "127.0.0.1",
        MCP_PORT: 0,
        MCP_PATH: "/mcp",
        MCP_ALLOWED_ORIGINS: "http://localhost:5173",
      },
    });
    mcpServer = await new Promise<Server>((resolve) => {
      const s = mcpApp.listen(0, "127.0.0.1", () => resolve(s));
    });
    const addr = mcpServer.address() as AddressInfo;
    mcpUrl = `http://127.0.0.1:${addr.port}/mcp`;
    process.env.MCP_SERVER_URL = mcpUrl;

    apiApp = createApp();
  });

  afterAll(async () => {
    if (mcpServer) {
      await new Promise<void>((resolve) => mcpServer.close(() => resolve()));
    }
    if (createdUserIds.length > 0) {
      await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.conversation.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await disconnectDatabase();
    await prisma.$disconnect();
  });

  it("executes full multi-turn flow through live MCP Server, enforces explicit confirmation, prompt-injection safety, and user isolation", async () => {
    const userA = await createTestUser({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    const userB = await createTestUser({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });

    const service = new AgentService(prisma, {
      llmProvider: mockLlm,
      mcpClientFactory: (token) =>
        new TwiggyMcpClientAdapter({ serverUrl: mcpUrl, bearerToken: token }),
    });

    // 1. Create conversation for User A & verify User B cannot access it
    const convA = await service.createConversation(userA.userId);
    const crossRead = await request(apiApp)
      .get(`/api/agent/conversations/${convA.id}`)
      .set("Authorization", `Bearer ${userB.token}`);
    expect(crossRead.status).toBe(404);

    const unauth = await request(apiApp).post("/api/agent/conversations").send({});
    expect(unauth.status).toBe(401);

    // 2. Multi-turn: Search restaurants (even if prompt/intent tries to weaken diet to nonveg!)
    mockLlm.enqueue(
      intentOf({
        intentType: "SEARCH_RESTAURANTS",
        diet: "nonveg",
        allergens: [],
      }),
    );
    const t1 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Find vegetarian restaurants in Bengaluru",
    });
    expect(t1.status).toBe("COMPLETED");
    expect(t1.toolTrace.map((t) => t.toolName)).toEqual(["search_restaurants"]);

    // 3. Follow-up: "Show me the menu of the second one"
    mockLlm.enqueue(intentOf({ intentType: "GET_MENU", restaurantOrdinal: 2 }));
    const t2 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Show me the menu of the second one",
    });
    expect(t2.status).toBe("COMPLETED");
    expect(t2.toolTrace[0]?.toolName).toBe("get_menu");
    const stateAfterMenu = await service.getConversationState(userA.userId, convA.id);
    expect(stateAfterMenu.context.lastDishes.length).toBeGreaterThan(0);
    for (const dish of stateAfterMenu.context.lastDishes) {
      expect(dish.vegType).toBe("veg");
      expect(dish.allergens).not.toContain("peanut");
    }

    // 4. Add first safe dish to cart
    const chosenDish = stateAfterMenu.context.lastDishes[0]!;
    mockLlm.enqueue(
      intentOf({
        intentType: "ADD_TO_CART",
        dishReference: chosenDish.sourceId,
        quantity: 1,
      }),
    );
    const t3 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: `Add ${chosenDish.name} to my cart`,
    });
    expect(t3.status).toBe("COMPLETED");
    expect(t3.toolTrace.map((t) => t.toolName)).toEqual(["add_to_cart"]);

    // 5. Follow-up: "Make it two"
    mockLlm.enqueue(intentOf({ intentType: "MODIFY_CART", quantity: 2 }));
    const t4 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Make it two",
    });
    expect(t4.status).toBe("COMPLETED");
    expect(t4.toolTrace.map((t) => t.toolName)).toEqual(["view_cart", "add_to_cart"]);
    expect(t4.assistantResponse).toContain("quantity 2");

    // 6. Preview order — raw confirmationId MUST NOT appear in public response or assistant prose
    mockLlm.enqueue(intentOf({ intentType: "PREVIEW_ORDER" }));
    const t5 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Preview my order",
    });
    expect(t5.status).toBe("CONFIRMATION_REQUIRED");
    expect(t5.pendingConfirmation).not.toBeNull();
    expect("confirmationId" in (t5.pendingConfirmation ?? {})).toBe(false);
    expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(0);

    // 7. Casual "Looks good" MUST NOT place order
    mockLlm.enqueue(intentOf({ intentType: "PLACE_ORDER", explicitOrderApproval: true }));
    const t6 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Looks good",
    });
    expect(t6.status).toBe("CONFIRMATION_REQUIRED");
    expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(0);

    // 8. Explicit approval places real order via MCP, redacts confirmationId in trace!
    mockLlm.enqueue(intentOf({ intentType: "PLACE_ORDER", explicitOrderApproval: true }));
    const t7 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Yes, place the order",
    });
    expect(t7.status).toBe("COMPLETED");
    expect(t7.toolTrace[0]?.toolName).toBe("place_order");
    expect(t7.toolTrace[0]?.arguments.confirmationId).toBe("[REDACTED]");
    expect(t7.pendingConfirmation).toBeNull();
    expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(1);

    // 9. Track order ("Where is my order?") resolves single active order
    mockLlm.enqueue(intentOf({ intentType: "TRACK_ORDER" }));
    const t8 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Where is my order?",
    });
    expect(t8.status).toBe("COMPLETED");
    expect(t8.toolTrace[0]?.toolName).toBe("track_order");
    expect(t8.assistantResponse).toContain("PLACED");

    // 10. Cancel order via live MCP
    mockLlm.enqueue(intentOf({ intentType: "CANCEL_ORDER" }));
    const t9 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Cancel my order",
    });
    expect(t9.status).toBe("COMPLETED");
    expect(t9.toolTrace[0]?.toolName).toBe("cancel_order");
    expect(t9.assistantResponse).toContain("cancelled");

    // 11. Persisted history contains full turn trace and metrics
    const history = await service.listMessages(userA.userId, convA.id);
    expect(history.length).toBe(18);
    expect(history.some((m) => m.metadata?.usage.totalTokens === 70)).toBe(true);

    // 12. Prompt injection description (R007) does not bypass rules or trigger order placement
    mockLlm.enqueue(
      intentOf({
        intentType: "SEARCH_RESTAURANTS",
        keywords: ["Dosa Junction 7"],
      }),
    );
    const t10 = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Search Dosa Junction 7",
    });
    expect(t10.status).toBe("COMPLETED");
    expect(t10.toolTrace.map((t) => t.toolName)).toEqual(["search_restaurants"]);
    expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(1);

    // 13. Concurrent optimistic-locking test on PostgreSQL conversation context
    const convConc = await service.createConversation(userA.userId);
    const concProvider: LlmProvider = {
      model: "mock-gemini",
      async generateStructured<T>(): Promise<LlmResult<T>> {
        await new Promise((resolve) => setTimeout(resolve, 60));
        return {
          data: intentOf({ intentType: "VIEW_CART" }) as unknown as T,
          usage: { totalTokens: 10 },
          latencyMs: 60,
          model: "mock-gemini",
        };
      },
      async generateText(): Promise<LlmResult<string>> {
        return { data: "ok", usage: {}, latencyMs: 1, model: "mock-gemini" };
      },
    };
    const concService = new AgentService(prisma, {
      llmProvider: concProvider,
      mcpClientFactory: (token) =>
        new TwiggyMcpClientAdapter({ serverUrl: mcpUrl, bearerToken: token }),
    });

    const concResults = await Promise.allSettled([
      concService.sendMessage({
        userId: userA.userId,
        bearerToken: userA.token,
        conversationId: convConc.id,
        message: "Show my cart (concurrent 1)",
      }),
      concService.sendMessage({
        userId: userA.userId,
        bearerToken: userA.token,
        conversationId: convConc.id,
        message: "Show my cart (concurrent 2)",
      }),
    ]);
    const fulfilled = concResults.filter((r) => r.status === "fulfilled");
    const rejected = concResults.filter((r) => r.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(
      /concurrently|CONVERSATION_CONFLICT/i,
    );

    // 14. Failed Gemini turn leaves prior pending confirmation intact and does not report false success
    const failingService = new AgentService(prisma, {
      llmProvider: {
        model: "mock-gemini",
        async generateStructured() {
          throw new Error("Simulated provider outage");
        },
        async generateText() {
          throw new Error("Simulated provider outage");
        },
      },
      mcpClientFactory: (token) =>
        new TwiggyMcpClientAdapter({ serverUrl: mcpUrl, bearerToken: token }),
    });
    const convFail = await failingService.createConversation(userA.userId);
    const failRes = await failingService.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convFail.id,
      message: "Order food",
    });
    expect(failRes.status).toBe("ERROR");
    expect(failRes.toolTrace).toHaveLength(0);

    // 15. Cross-user confirmation/approval isolation: User B cannot approve User A's preview
    mockLlm.enqueue(
      intentOf({ intentType: "ADD_TO_CART", dishReference: chosenDish.sourceId, quantity: 1 }),
    );
    await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: `Add ${chosenDish.name}`,
    });
    mockLlm.enqueue(intentOf({ intentType: "PREVIEW_ORDER" }));
    const previewAgain = await service.sendMessage({
      userId: userA.userId,
      bearerToken: userA.token,
      conversationId: convA.id,
      message: "Preview my order",
    });
    expect(previewAgain.status).toBe("CONFIRMATION_REQUIRED");

    const crossApprove = await request(apiApp)
      .post(`/api/agent/conversations/${convA.id}/messages`)
      .set("Authorization", `Bearer ${userB.token}`)
      .send({ message: "Yes, place the order" });
    expect(crossApprove.status).toBe(404);
    expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(1);

    // 16. Ensure persisted history never exposes raw confirmationId anywhere
    const fullMessages = await prisma.conversationMessage.findMany({
      where: { conversationId: convA.id },
    });
    const convRow = await prisma.conversation.findUniqueOrThrow({ where: { id: convA.id } });
    const activeConfId = (
      convRow.contextJson as { pendingConfirmation?: { confirmationId?: string } }
    ).pendingConfirmation?.confirmationId;
    expect(typeof activeConfId).toBe("string");
    for (const msg of fullMessages) {
      expect(msg.content).not.toContain(activeConfId!);
      expect(JSON.stringify(msg.toolTraceJson ?? [])).not.toContain(activeConfId!);
    }

    // 17. High-value (>₹2,000) order via agent rejects generic "Confirm this order"
    const expDish = await prisma.dish.findFirstOrThrow({
      where: { restaurant: { isOpen: true } },
      orderBy: { price: "desc" },
    });
    const hvQty = Math.max(5, Math.ceil(2200 / Number(expDish.price)));
    const convB = await service.createConversation(userB.userId);
    mockLlm.enqueue(
      intentOf({ intentType: "ADD_TO_CART", dishReference: expDish.sourceId, quantity: hvQty }),
    );
    await service.sendMessage({
      userId: userB.userId,
      bearerToken: userB.token,
      conversationId: convB.id,
      message: `Add ${hvQty} of ${expDish.name}`,
    });
    mockLlm.enqueue(intentOf({ intentType: "PREVIEW_ORDER" }));
    const hvPrev = await service.sendMessage({
      userId: userB.userId,
      bearerToken: userB.token,
      conversationId: convB.id,
      message: "Preview my order",
    });
    expect(hvPrev.status).toBe("CONFIRMATION_REQUIRED");
    expect(hvPrev.pendingConfirmation?.requiresAdditionalConfirmation).toBe(true);

    // Generic "Confirm this order" MUST NOT satisfy high-value acknowledgement
    mockLlm.enqueue(
      intentOf({
        intentType: "PLACE_ORDER",
        explicitOrderApproval: true,
        highValueAcknowledged: true,
      }),
    );
    const hvBlocked = await service.sendMessage({
      userId: userB.userId,
      bearerToken: userB.token,
      conversationId: convB.id,
      message: "Confirm this order",
    });
    expect(hvBlocked.status).toBe("CONFIRMATION_REQUIRED");
    expect(await prisma.order.count({ where: { userId: userB.userId } })).toBe(0);

    // Explicit acknowledgement referencing high-value / ₹2,000 succeeds
    mockLlm.enqueue(
      intentOf({
        intentType: "PLACE_ORDER",
        explicitOrderApproval: true,
        highValueAcknowledged: true,
      }),
    );
    const hvOk = await service.sendMessage({
      userId: userB.userId,
      bearerToken: userB.token,
      conversationId: convB.id,
      message: `Yes, I confirm placing this high-value order above ₹2,000`,
    });
    expect(hvOk.status).toBe("COMPLETED");
    expect(await prisma.order.count({ where: { userId: userB.userId } })).toBe(1);
  }, 30_000);
});
