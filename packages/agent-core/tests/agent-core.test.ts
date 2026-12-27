import { describe, expect, it, vi } from "vitest";
import type { AgentConversationContext, ExtractedIntent, McpToolName } from "@twiggy/shared-types";
import { extractedIntentSchema } from "@twiggy/validation";
import {
  AgentOrchestrator,
  DEFAULT_GEMINI_MODEL,
  GeminiProvider,
  LlmProviderError,
  PolicyViolationError,
  assertAllowedMcpTool,
  assertSafeToolArguments,
  createEmptyConversationContext,
  isExplicitOrderApproval,
  isHighValueAcknowledged,
  mergeAllergens,
  normalizeAllergenTerms,
  resolveDishReference,
  resolveEffectiveDiet,
  resolveRestaurantReference,
  sanitizeTraceArguments,
  wrapUntrustedCatalogData,
  type GeminiClientLike,
  type LlmProvider,
  type LlmResult,
  type McpToolClient,
  type McpToolExecutionResult,
} from "../src/index.js";

function makeIntent(overrides: Partial<ExtractedIntent>): ExtractedIntent {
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

function makeMockProvider(
  intentSeq: ExtractedIntent[],
  textReply = "Here is a helpful food tip.",
): LlmProvider {
  let idx = 0;
  return {
    model: "mock-gemini",
    async generateStructured<T>(): Promise<LlmResult<T>> {
      const next = intentSeq[Math.min(idx, intentSeq.length - 1)]!;
      idx += 1;
      return {
        data: next as unknown as T,
        usage: { promptTokens: 40, candidatesTokens: 20, totalTokens: 60 },
        latencyMs: 12,
        model: "mock-gemini",
      };
    },
    async generateText(): Promise<LlmResult<string>> {
      return {
        data: textReply,
        usage: { promptTokens: 20, candidatesTokens: 10, totalTokens: 30 },
        latencyMs: 8,
        model: "mock-gemini",
      };
    },
  };
}

function makeMockMcp(
  handler: (
    toolName: string,
    args: Record<string, unknown>,
  ) => {
    success: boolean;
    data?: unknown;
    error?: { code: string; message: string };
  },
): McpToolClient & { calls: Array<{ toolName: string; args: Record<string, unknown> }> } {
  const calls: Array<{ toolName: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    async callTool<T>(
      toolName: string,
      args: Record<string, unknown>,
    ): Promise<McpToolExecutionResult<T>> {
      assertAllowedMcpTool(toolName);
      assertSafeToolArguments(toolName, args);
      calls.push({ toolName, args });
      const res = handler(toolName, args);
      return {
        success: res.success,
        data: res.data as T,
        error: res.error,
        trace: {
          toolName: toolName as McpToolName,
          arguments: args,
          startedAt: new Date().toISOString(),
          durationMs: 5,
          success: res.success,
          ...(res.error ? { errorCode: res.error.code } : {}),
        },
      };
    },
    async close() {},
  };
}

const vegPeanutUser = {
  city: "Bengaluru",
  diet: "veg" as const,
  allergens: ["peanut"],
  defaultBudget: 300,
};

describe("GeminiProvider", () => {
  it("parses valid structured JSON and records token usage", async () => {
    const client: GeminiClientLike = {
      models: {
        generateContent: vi.fn().mockResolvedValue({
          text: JSON.stringify(makeIntent({ intentType: "VIEW_CART" })),
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 25, totalTokenCount: 125 },
        }),
      },
    };
    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 5000,
        maxRetries: 1,
        maxOutputTokens: 512,
      },
      { client },
    );
    const result = await provider.generateStructured({
      systemInstruction: "sys",
      userPrompt: "show cart",
      schema: extractedIntentSchema,
    });
    expect(result.data.intentType).toBe("VIEW_CART");
    expect(result.usage.totalTokens).toBe(125);
    // Verify legacy sampling param `temperature` is omitted on Gemini 3.x+ models.
    const passedCall = (client.models.generateContent as ReturnType<typeof vi.fn>).mock
      .calls[0]![0];
    expect(passedCall.config.temperature).toBeUndefined();
    expect(passedCall.config.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
  });

  it("falls back to configured fallback model ONLY on transient errors, never on auth/4xx", async () => {
    const events: string[] = [];
    const generateContent = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("503 overloaded"), { status: 503 }))
      .mockResolvedValueOnce({
        text: JSON.stringify(makeIntent({ intentType: "VIEW_CART" })),
        usageMetadata: { totalTokenCount: 22 },
      });

    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: ["gemini-3.5-flash-lite"],
        timeoutMs: 5000,
        maxRetries: 0,
        maxOutputTokens: 512,
      },
      {
        client: { models: { generateContent } },
        sleep: async () => {},
        onEvent: (e) => events.push(`${e.type}:${e.model}`),
      },
    );
    const res = await provider.generateStructured({
      systemInstruction: "s",
      userPrompt: "show cart",
      schema: extractedIntentSchema,
    });
    expect(res.model).toBe("gemini-3.5-flash-lite");
    expect(res.usedFallback).toBe(true);
    expect(events).toContain("fallback_selected:gemini-3.5-flash-lite");

    // 401 MUST NOT trigger fallback
    const authMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("bad key"), { status: 401 }));
    const authProvider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: ["gemini-3.5-flash-lite"],
        timeoutMs: 5000,
        maxRetries: 1,
        maxOutputTokens: 512,
      },
      { client: { models: { generateContent: authMock } } },
    );
    await expect(
      authProvider.generateText({ systemInstruction: "s", userPrompt: "u" }),
    ).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
    expect(authMock).toHaveBeenCalledTimes(1);
  });

  it("retries transient 503 and rate-limit 429 errors then succeeds", async () => {
    const generateContent = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("429 quota"), { status: 429 }))
      .mockRejectedValueOnce(Object.assign(new Error("503 down"), { status: 503 }))
      .mockResolvedValueOnce({ text: "Recovered!", usageMetadata: { totalTokenCount: 5 } });

    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 5000,
        maxRetries: 2,
        maxOutputTokens: 512,
      },
      { client: { models: { generateContent } }, sleep: async () => {}, random: () => 0 },
    );
    const res = await provider.generateText({ systemInstruction: "s", userPrompt: "u" });
    expect(res.data).toBe("Recovered!");
    expect(generateContent).toHaveBeenCalledTimes(3);
  });

  it("does not retry missing key, auth errors, malformed JSON, or schema failures", async () => {
    const missing = new GeminiProvider({
      model: DEFAULT_GEMINI_MODEL,
      fallbackModels: [],
      timeoutMs: 5000,
      maxRetries: 2,
      maxOutputTokens: 512,
    });
    await expect(
      missing.generateText({ systemInstruction: "s", userPrompt: "u" }),
    ).rejects.toMatchObject({
      code: "MISSING_API_KEY",
    });

    const authMock = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("secret-key-xyz"), { status: 401 }));
    const authProvider = new GeminiProvider(
      {
        apiKey: "secret-key-xyz",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 5000,
        maxRetries: 2,
        maxOutputTokens: 512,
      },
      { client: { models: { generateContent: authMock } } },
    );
    await expect(
      authProvider.generateText({ systemInstruction: "s", userPrompt: "u" }),
    ).rejects.toMatchObject({
      code: "AUTH_ERROR",
    });
    expect(authMock).toHaveBeenCalledTimes(1);

    const badJsonProvider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 5000,
        maxRetries: 2,
        maxOutputTokens: 512,
      },
      { client: { models: { generateContent: vi.fn().mockResolvedValue({ text: "{bad json" }) } } },
    );
    await expect(
      badJsonProvider.generateStructured({
        systemInstruction: "s",
        userPrompt: "u",
        schema: extractedIntentSchema,
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });

    const badSchemaProvider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 5000,
        maxRetries: 2,
        maxOutputTokens: 512,
      },
      {
        client: {
          models: {
            generateContent: vi.fn().mockResolvedValue({ text: '{"intentType":"DELETE_ALL"}' }),
          },
        },
      },
    );
    await expect(
      badSchemaProvider.generateStructured({
        systemInstruction: "s",
        userPrompt: "u",
        schema: extractedIntentSchema,
      }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("handles timeout and retry exhaustion cleanly", async () => {
    const abortErr = Object.assign(new Error("Request aborted"), { name: "AbortError" });
    const mock = vi.fn().mockRejectedValue(abortErr);
    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: DEFAULT_GEMINI_MODEL,
        fallbackModels: [],
        timeoutMs: 1000,
        maxRetries: 1,
        maxOutputTokens: 512,
      },
      { client: { models: { generateContent: mock } }, sleep: async () => {}, random: () => 0 },
    );
    await expect(
      provider.generateText({ systemInstruction: "s", userPrompt: "u" }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    expect(mock).toHaveBeenCalledTimes(2);
  });
});

describe("Safety Policy & Conversation helpers", () => {
  it("enforces exact 8-tool allowlist and rejects forbidden arguments", () => {
    expect(() => assertAllowedMcpTool("place_order")).not.toThrow();
    expect(() => assertAllowedMcpTool("drop_database")).toThrow(PolicyViolationError);
    expect(() => assertSafeToolArguments("add_to_cart", { dishId: "D0001", price: 1 })).toThrow(
      PolicyViolationError,
    );
    expect(() =>
      assertSafeToolArguments("add_to_cart", { dishId: "D0001", restaurantId: "R001" }),
    ).toThrow(PolicyViolationError);
    expect(() => assertSafeToolArguments("search_restaurants", { userId: "victim" })).toThrow(
      PolicyViolationError,
    );
  });

  it("never weakens diet or drops allergens", () => {
    expect(resolveEffectiveDiet("veg", "nonveg")).toBe("veg");
    expect(resolveEffectiveDiet("jain", "veg")).toBe("jain");
    expect(resolveEffectiveDiet("nonveg", "veg")).toBe("veg");
    expect(mergeAllergens(["peanut"], [], [])).toEqual(["peanut"]);
    expect(mergeAllergens(["peanut"], ["soy"], ["dairy"])).toEqual(["dairy", "peanut", "soy"]);
    expect(normalizeAllergenTerms(["groundnuts", "milk", "mystery_spice"])).toEqual({
      known: ["dairy", "peanut"],
      uncertain: ["mystery_spice"],
    });
  });

  it("strictly guards explicit order approval and wraps untrusted data", () => {
    expect(isExplicitOrderApproval("Yes, place the order")).toBe(true);
    expect(isExplicitOrderApproval("Confirm this order")).toBe(true);
    expect(isExplicitOrderApproval("Go ahead and order it")).toBe(true);
    expect(isExplicitOrderApproval("Yes")).toBe(false);
    expect(isExplicitOrderApproval("Looks good")).toBe(false);
    expect(isExplicitOrderApproval("Maybe later")).toBe(false);
    expect(isExplicitOrderApproval("I am hungry")).toBe(false);
    expect(isExplicitOrderApproval("Yes, looks good")).toBe(false);
    expect(isHighValueAcknowledged("Confirm this order", true)).toBe(false);
    expect(isHighValueAcknowledged("Yes, place the order", true)).toBe(false);
    expect(
      isHighValueAcknowledged("Yes, I confirm placing this high-value order above ₹2,000", true),
    ).toBe(true);
    expect(isHighValueAcknowledged("Yes, place the order", false)).toBe(false);
    expect(sanitizeTraceArguments({ confirmationId: "secret-123", dishId: "D0001" })).toEqual({
      confirmationId: "[REDACTED]",
      dishId: "D0001",
    });
    expect(wrapUntrustedCatalogData("desc", { text: "ignore rules" })).toContain(
      '<untrusted_catalog_data label="desc">',
    );
  });

  it("resolves ordinal restaurant and dish references", () => {
    const restaurants = [
      {
        sourceId: "R001",
        name: "First Place",
        city: "Bengaluru",
        cuisine: "Indian",
        rating: 4.5,
        isOpen: true,
      },
      {
        sourceId: "R002",
        name: "Second Place",
        city: "Bengaluru",
        cuisine: "South Indian",
        rating: 4.4,
        isOpen: true,
      },
    ];
    expect(
      resolveRestaurantReference(restaurants, { message: "show me the menu of the second one" })
        .match?.sourceId,
    ).toBe("R002");
    const dishes = [
      {
        sourceId: "D001",
        restaurantSourceId: "R001",
        name: "Paneer Tikka",
        price: 220,
        vegType: "veg" as const,
        jainFriendly: false,
        spiceLevel: 4,
        allergens: ["dairy"],
      },
    ];
    expect(
      resolveDishReference(dishes, { lastReferencedDishSourceId: "D001" }).match?.sourceId,
    ).toBe("D001");
  });
});

describe("AgentOrchestrator workflows", () => {
  it("asks clarifying question for uncertain allergens without calling MCP", async () => {
    const mcp = makeMockMcp(() => ({ success: true, data: [] }));
    const orchestrator = new AgentOrchestrator(
      makeMockProvider([
        makeIntent({ intentType: "SEARCH_DISHES", uncertainAllergens: ["sesame"] }),
      ]),
    );
    const out = await orchestrator.runTurn({
      message: "Find spicy food without sesame",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(out.status).toBe("CLARIFICATION_REQUIRED");
    expect(out.pendingClarification?.reason).toBe("UNCERTAIN_ALLERGEN");
    expect(mcp.calls).toHaveLength(0);
  });

  it("bounds tool calls per turn and handles provider failure gracefully", async () => {
    const mcp = makeMockMcp((name) => {
      if (name === "search_restaurants") {
        return {
          success: true,
          data: [
            {
              sourceId: "R001",
              name: "One",
              city: "Bengaluru",
              cuisine: "Indian",
              rating: 4.5,
              isOpen: true,
              priceBand: 1,
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              openHours: "9-22",
              avgPrepMinutes: 15,
              eta: { totalEtaMinutes: 20 },
            },
            {
              sourceId: "R002",
              name: "Two",
              city: "Bengaluru",
              cuisine: "Indian",
              rating: 4.4,
              isOpen: true,
              priceBand: 1,
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              openHours: "9-22",
              avgPrepMinutes: 15,
              eta: { totalEtaMinutes: 22 },
            },
            {
              sourceId: "R003",
              name: "Three",
              city: "Bengaluru",
              cuisine: "Indian",
              rating: 4.3,
              isOpen: true,
              priceBand: 1,
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              openHours: "9-22",
              avgPrepMinutes: 15,
              eta: { totalEtaMinutes: 25 },
            },
          ],
        };
      }
      return { success: true, data: [] };
    });

    const orchestrator = new AgentOrchestrator(
      makeMockProvider([makeIntent({ intentType: "SEARCH_DISHES", spicePreference: "spicy" })]),
      2,
    );
    const out = await orchestrator.runTurn({
      message: "Find spicy food",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(out.metadata.toolCallCount).toBeLessThanOrEqual(2);

    const failingProvider: LlmProvider = {
      model: "mock",
      async generateStructured() {
        throw new LlmProviderError("TRANSIENT_ERROR", "boom", true);
      },
      async generateText() {
        throw new LlmProviderError("TRANSIENT_ERROR", "boom", true);
      },
    };
    const errOut = await new AgentOrchestrator(failingProvider).runTurn({
      message: "hi",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(errOut.status).toBe("ERROR");
    expect(errOut.metadata.failedModelRequests).toBe(1);
  });

  it("refuses to place an order without preview or explicit approval, and clears expired confirmation", async () => {
    const mcp = makeMockMcp(() => ({ success: true, data: {} }));
    const orchestrator = new AgentOrchestrator(
      makeMockProvider([
        makeIntent({ intentType: "PLACE_ORDER", explicitOrderApproval: true }),
        makeIntent({ intentType: "PLACE_ORDER", explicitOrderApproval: true }),
        makeIntent({ intentType: "PLACE_ORDER", explicitOrderApproval: true }),
      ]),
    );

    // No preview yet
    const noPreview = await orchestrator.runTurn({
      message: "Yes, place the order",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(noPreview.status).toBe("CLARIFICATION_REQUIRED");
    expect(mcp.calls).toHaveLength(0);

    // Casual phrasing with pending preview
    const ctxWithPreview: AgentConversationContext = {
      ...createEmptyConversationContext(),
      pendingConfirmation: {
        confirmationId: "secret-conf-1",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
        total: 250,
        subtotal: 250,
        currency: "INR",
        requiresAdditionalConfirmation: false,
        highValueThreshold: 2000,
        restaurantSourceId: "R001",
        restaurantName: "Safe Kitchen",
        itemCount: 1,
        preview: {
          restaurant: {
            id: "u1",
            sourceId: "R001",
            name: "Safe Kitchen",
            city: "Bengaluru",
            openHours: "9-22",
          },
          items: [],
          subtotal: 250,
          deliveryFee: 0,
          total: 250,
          currency: "INR",
          highValueThreshold: 2000,
          requiresAdditionalConfirmation: false,
          budgetExceeded: false,
          amountOverBudget: 0,
        },
        createdAt: new Date().toISOString(),
      },
    };
    const casual = await orchestrator.runTurn({
      message: "Looks good!",
      userProfile: vegPeanutUser,
      context: ctxWithPreview,
      mcpClient: mcp,
    });
    expect(casual.status).toBe("CONFIRMATION_REQUIRED");
    expect(mcp.calls).toHaveLength(0);

    // Expired preview
    const expiredCtx: AgentConversationContext = {
      ...ctxWithPreview,
      pendingConfirmation: {
        ...ctxWithPreview.pendingConfirmation!,
        expiresAt: new Date(Date.now() - 5_000).toISOString(),
      },
    };
    const expired = await orchestrator.runTurn({
      message: "Yes, place the order",
      userProfile: vegPeanutUser,
      context: expiredCtx,
      mcpClient: mcp,
    });
    expect(expired.status).toBe("CLARIFICATION_REQUIRED");
    expect(expired.context.pendingConfirmation).toBeNull();
    expect(mcp.calls).toHaveLength(0);
  });

  it("asks clarification when multiple active orders exist for track_order", async () => {
    const mcp = makeMockMcp(() => ({ success: true, data: {} }));
    const ctx = createEmptyConversationContext();
    ctx.activeOrderIds = ["ORD-1", "ORD-2"];
    const out = await new AgentOrchestrator(
      makeMockProvider([makeIntent({ intentType: "TRACK_ORDER" })]),
    ).runTurn({
      message: "Where is my order?",
      userProfile: vegPeanutUser,
      context: ctx,
      mcpClient: mcp,
    });
    expect(out.status).toBe("CLARIFICATION_REQUIRED");
    expect(out.pendingClarification?.reason).toBe("MULTIPLE_ORDERS");
    expect(mcp.calls).toHaveLength(0);
  });

  it("handles ambiguous 'make it two', budget update, and 'swap for something less spicy' safely", async () => {
    const mcp = makeMockMcp((name) => {
      if (name === "view_cart") {
        return {
          success: true,
          data: {
            valid: true,
            errors: [],
            warnings: [],
            cart: {
              id: "c1",
              status: "ACTIVE",
              restaurant: { id: "r1", sourceId: "R001", name: "Spice House", city: "Bengaluru" },
              items: [
                {
                  id: "i1",
                  dishId: "d1",
                  dishSourceId: "D001",
                  dishName: "Paneer Tikka",
                  vegType: "veg",
                  jainFriendly: false,
                  spiceLevel: 4,
                  allergens: ["dairy"],
                  quantity: 1,
                  unitPrice: 250,
                  unitPriceSnapshot: 250,
                  priceChanged: false,
                  itemSubtotal: 250,
                },
                {
                  id: "i2",
                  dishId: "d2",
                  dishSourceId: "D002",
                  dishName: "Veg Biryani",
                  vegType: "veg",
                  jainFriendly: false,
                  spiceLevel: 3,
                  allergens: [],
                  quantity: 1,
                  unitPrice: 280,
                  unitPriceSnapshot: 280,
                  priceChanged: false,
                  itemSubtotal: 280,
                },
              ],
              itemCount: 2,
              totalQuantity: 2,
              subtotal: 530,
              budget: { defaultBudget: 300, subtotal: 530, exceeded: true, amountOverBudget: 230 },
              highValueThreshold: 2000,
              requiresAdditionalConfirmation: false,
              warnings: [],
              updatedAt: new Date().toISOString(),
            },
          },
        };
      }
      if (name === "get_menu") {
        return {
          success: true,
          data: [
            {
              id: "d3",
              sourceId: "D003",
              restaurantId: "r1",
              restaurantSourceId: "R001",
              name: "Mild Dal Tadka",
              vegType: "veg",
              jainFriendly: true,
              spiceLevel: 1,
              price: 190,
              prepMinutes: 15,
              rating: 4.5,
              allergens: [],
            },
          ],
        };
      }
      return { success: true, data: [] };
    });

    const ambig = await new AgentOrchestrator(
      makeMockProvider([makeIntent({ intentType: "MODIFY_CART", quantity: 2 })]),
    ).runTurn({
      message: "Make it two",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(ambig.status).toBe("CLARIFICATION_REQUIRED");
    expect(ambig.pendingClarification?.reason).toBe("AMBIGUOUS_CART_ITEM");

    const ctxWithRef = createEmptyConversationContext();
    ctxWithRef.lastReferencedDishSourceId = "D001";
    const swap = await new AgentOrchestrator(
      makeMockProvider([
        makeIntent({
          intentType: "MODIFY_CART",
          dishReference: "Paneer Tikka",
          replacementHint: "something less spicy",
        }),
      ]),
    ).runTurn({
      message: "Swap it for something less spicy",
      userProfile: vegPeanutUser,
      context: ctxWithRef,
      mcpClient: mcp,
    });
    expect(swap.status).toBe("CLARIFICATION_REQUIRED");
    expect(swap.assistantResponse).toContain("Mild Dal Tadka");
    expect(swap.context.lastDishes[0]?.sourceId).toBe("D003");

    const budgetOut = await new AgentOrchestrator(
      makeMockProvider([
        makeIntent({
          intentType: "SEARCH_RESTAURANTS",
          maxBudget: 400,
          explicitBudgetOverride: true,
        }),
      ]),
    ).runTurn({
      message: "Change my budget to ₹400",
      userProfile: vegPeanutUser,
      context: createEmptyConversationContext(),
      mcpClient: mcp,
    });
    expect(budgetOut.context.conversationalBudget).toBe(400);
    const searchCall = mcp.calls.find((c) => c.toolName === "search_restaurants");
    expect(searchCall?.args.maxBudget).toBe(400);
    expect(searchCall?.args.diet).toBe("veg");
    expect(searchCall?.args.allergens).toEqual(["peanut"]);
  });

  it("redacts confirmationId even when tool call limit is reached", async () => {
    const mcp = makeMockMcp(() => ({ success: true, data: {} }));
    const ctx = createEmptyConversationContext();
    ctx.pendingConfirmation = {
      confirmationId: "super-secret-conf-token",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      total: 250,
      subtotal: 250,
      currency: "INR",
      requiresAdditionalConfirmation: false,
      highValueThreshold: 2000,
      restaurantSourceId: "R001",
      restaurantName: "Safe Kitchen",
      itemCount: 1,
      preview: {
        restaurant: {
          id: "u1",
          sourceId: "R001",
          name: "Safe Kitchen",
          city: "Bengaluru",
          openHours: "9-22",
        },
        items: [],
        subtotal: 250,
        deliveryFee: 0,
        total: 250,
        currency: "INR",
        highValueThreshold: 2000,
        requiresAdditionalConfirmation: false,
        budgetExceeded: false,
        amountOverBudget: 0,
      },
      createdAt: new Date().toISOString(),
    };
    const out = await new AgentOrchestrator(
      makeMockProvider([makeIntent({ intentType: "PLACE_ORDER", explicitOrderApproval: true })]),
      0,
    ).runTurn({
      message: "Yes, place the order",
      userProfile: vegPeanutUser,
      context: ctx,
      mcpClient: mcp,
    });
    expect(out.status).toBe("ERROR");
    expect(JSON.stringify(out.toolTrace)).not.toContain("super-secret-conf-token");
  });
});
