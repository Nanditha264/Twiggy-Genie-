import { describe, expect, it, vi } from "vitest";
import type { CartView, ExtractedIntent } from "@twiggy/shared-types";
import { createEmptyConversationContext } from "../src/conversation-manager.js";
import type { LlmProvider } from "../src/gemini-provider.js";
import type { McpToolClient } from "../src/mcp-client.js";
import { AgentOrchestrator } from "../src/orchestrator.js";
import { parseStrictMaxRating } from "../src/safety-policy.js";

function makeProvider(intents: Array<Partial<ExtractedIntent>>): LlmProvider {
  let idx = 0;
  return {
    model: "mock",
    async generateStructured() {
      const next = intents[Math.min(idx, intents.length - 1)]!;
      idx += 1;
      return {
        data: {
          intentType: "SEARCH_DISHES",
          confidence: 0.95,
          allergens: [],
          uncertainAllergens: [],
          budgetScope: "unspecified",
          explicitBudgetOverride: false,
          keywords: [],
          missingInformation: [],
          ...next,
        } as ExtractedIntent,
        usage: {},
        latencyMs: 1,
        model: "mock",
      };
    },
    async generateText() {
      return { data: "ok", usage: {}, latencyMs: 1, model: "mock" };
    },
  };
}

function makeCart(
  qty: number,
  unitPrice: number,
  dishSourceId = "D2114",
  dishName = "Mysore Masala Dosa (Regular)",
): CartView {
  const subtotal = qty * unitPrice;
  return {
    id: "cart-1",
    status: "ACTIVE",
    restaurant: {
      id: "r1",
      sourceId: "R085",
      name: "Sweet Corner 85",
      city: "Bengaluru",
      isOpen: true,
      openHours: "09:00-23:00",
    },
    items: [
      {
        id: "item-uuid-1",
        dishId: "dish-uuid-1",
        dishSourceId,
        dishName,
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 4,
        allergens: [],
        quantity: qty,
        unitPrice,
        unitPriceSnapshot: unitPrice,
        priceChanged: false,
        itemSubtotal: subtotal,
      },
    ],
    itemCount: 1,
    totalQuantity: qty,
    subtotal,
    budget: { defaultBudget: 1000, subtotal, exceeded: false, amountOverBudget: 0 },
    highValueThreshold: 2000,
    requiresAdditionalConfirmation: false,
    warnings: [],
    updatedAt: new Date().toISOString(),
  };
}

describe("Issue 1 — Multi-turn budget & spice constraint retention", () => {
  it("retains ₹250 budget and mild spice across follow-ups even when LLM echoes defaultBudget=1000", async () => {
    const provider = makeProvider([
      { intentType: "SEARCH_DISHES", spicePreference: "spicy" },
      { intentType: "SEARCH_DISHES", spicePreference: "mild" },
      { intentType: "SEARCH_DISHES", maxBudget: 250, explicitBudgetOverride: true },
      // Simulate Gemini echoing user profile defaultBudget=1000 on "Show me three options."
      { intentType: "SEARCH_DISHES", maxBudget: 1000, explicitBudgetOverride: false },
      { intentType: "CLARIFICATION_REQUIRED" },
      // Explicit new budget replaces ₹250 cleanly
      { intentType: "SEARCH_DISHES", maxBudget: 300, explicitBudgetOverride: true },
    ]);

    const callTool = vi.fn(async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === "search_restaurants") {
        return {
          success: true,
          data: [
            {
              id: "r1",
              sourceId: "R001",
              name: "Chaat Hub 1",
              city: "Bengaluru",
              cuisine: "South Indian",
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              rating: 4.7,
              openHours: "09:00-23:00",
              isOpen: true,
              priceBand: 2,
              avgPrepMinutes: 15,
              eta: {
                preparationMinutes: 15,
                travelMinutes: 10,
                totalEtaMinutes: 25,
                straightLineDistanceKm: 2,
                roadDistanceKm: 2.6,
                coordinateSource: "city_default",
                assumedSpeedKmh: 25,
                roadDistanceMultiplier: 1.3,
              },
            },
          ],
          trace: {
            toolName: "search_restaurants" as const,
            arguments: args,
            startedAt: new Date().toISOString(),
            durationMs: 5,
            success: true,
          },
        };
      }
      return {
        success: true,
        data: [
          {
            id: "d1",
            sourceId: "D0010",
            restaurantId: "r1",
            restaurantSourceId: "R001",
            restaurantName: "Chaat Hub 1",
            restaurantCity: "Bengaluru",
            restaurantIsOpen: true,
            name: "Lemon Rice (Regular)",
            vegType: "veg",
            jainFriendly: false,
            spiceLevel: 2,
            price: 228,
            prepMinutes: 10,
            rating: 4.5,
            allergens: [],
          },
          {
            id: "d2",
            sourceId: "D0009",
            restaurantId: "r1",
            restaurantSourceId: "R001",
            restaurantName: "Chaat Hub 1",
            restaurantCity: "Bengaluru",
            restaurantIsOpen: true,
            name: "Rava Upma (Regular)",
            vegType: "veg",
            jainFriendly: false,
            spiceLevel: 1,
            price: 228,
            prepMinutes: 10,
            rating: 4.4,
            allergens: [],
          },
          {
            id: "d3",
            sourceId: "D0023",
            restaurantId: "r1",
            restaurantSourceId: "R001",
            restaurantName: "Chaat Hub 1",
            restaurantCity: "Bengaluru",
            restaurantIsOpen: true,
            name: "Lemon Rice (Combo)",
            vegType: "veg",
            jainFriendly: false,
            spiceLevel: 1,
            price: 228,
            prepMinutes: 10,
            rating: 4.3,
            allergens: [],
          },
          {
            id: "d4",
            sourceId: "D0099",
            restaurantId: "r1",
            restaurantSourceId: "R001",
            restaurantName: "Chaat Hub 1",
            restaurantCity: "Bengaluru",
            restaurantIsOpen: true,
            name: "Extra Dish",
            vegType: "veg",
            jainFriendly: false,
            spiceLevel: 1,
            price: 200,
            prepMinutes: 10,
            rating: 4.2,
            allergens: [],
          },
        ],
        trace: {
          toolName: "get_menu" as const,
          arguments: args,
          startedAt: new Date().toISOString(),
          durationMs: 5,
          success: true,
        },
      };
    });

    const orch = new AgentOrchestrator(provider);
    const mcpClient: McpToolClient = { callTool, close: async () => undefined };
    const profile = { city: "Bengaluru", diet: "veg" as const, allergens: [], defaultBudget: 1000 };

    let ctx = createEmptyConversationContext();
    ctx = (
      await orch.runTurn({
        message: "I'm looking for spicy vegetarian food.",
        userProfile: profile,
        context: ctx,
        mcpClient,
      })
    ).context;
    ctx = (
      await orch.runTurn({
        message: "Make it less spicy.",
        userProfile: profile,
        context: ctx,
        mcpClient,
      })
    ).context;
    expect(ctx.conversationalSpicePreference).toBe("mild");

    ctx = (
      await orch.runTurn({
        message: "Keep every option under ₹250.",
        userProfile: profile,
        context: ctx,
        mcpClient,
      })
    ).context;
    expect(ctx.conversationalBudget).toBe(250);

    const turn4 = await orch.runTurn({
      message: "Show me three options.",
      userProfile: profile,
      context: ctx,
      mcpClient,
    });
    ctx = turn4.context;
    expect(ctx.conversationalBudget).toBe(250);
    expect(ctx.conversationalSpicePreference).toBe("mild");
    expect(ctx.lastDishes).toHaveLength(3);
    const turn4MenuArgs = callTool.mock.calls.filter(([n]) => n === "get_menu").at(-1)?.[1];
    expect(turn4MenuArgs?.maxPrice).toBe(250);
    expect(turn4MenuArgs?.maxSpice).toBe(2);

    const turn5 = await orch.runTurn({
      message: "Which one would you recommend?",
      userProfile: profile,
      context: ctx,
      mcpClient,
    });
    expect(turn5.assistantResponse).toContain("Lemon Rice (Regular)");
    expect(turn5.assistantResponse).toContain("₹250.00 budget");

    const turn6 = await orch.runTurn({
      message: "Increase budget to ₹300.",
      userProfile: profile,
      context: turn5.context,
      mcpClient,
    });
    expect(turn6.context.conversationalBudget).toBe(300);
  });
});

describe("Issue 2 — Explicit budget explanation on existing cart", () => {
  it("reports exact over-budget amount, exact match, within-budget, and preserves cart on suggestion-only requests", async () => {
    const profile = { city: "Bengaluru", diet: "veg" as const, allergens: [], defaultBudget: 1000 };
    const overCart = makeCart(3, 272); // ₹816
    const exactCart = makeCart(2, 200); // ₹400
    const underCart = makeCart(1, 272); // ₹272

    const runView = async (cart: CartView, msg: string, maxBudget: number) => {
      const orch = new AgentOrchestrator(makeProvider([{ intentType: "VIEW_CART", maxBudget }]));
      return orch.runTurn({
        message: msg,
        userProfile: profile,
        context: createEmptyConversationContext(),
        mcpClient: {
          callTool: vi.fn(async () => ({
            success: true,
            data: { valid: true, errors: [], warnings: [], cart },
            trace: {
              toolName: "view_cart" as const,
              arguments: {},
              startedAt: new Date().toISOString(),
              durationMs: 5,
              success: true,
            },
          })),
          close: async () => undefined,
        },
      });
    };

    const overOut = await runView(overCart, "My maximum budget is ₹400. Check my cart.", 400);
    expect(overOut.assistantResponse).toContain("exceeds your ₹400.00 budget by ₹416.00");
    expect(overOut.assistantResponse).toContain("from 3 to 1");
    expect(overOut.assistantResponse).toContain("₹272.00 INR");

    const exactOut = await runView(exactCart, "Check my ₹400 budget.", 400);
    expect(exactOut.assistantResponse).toContain("exactly at your ₹400.00 budget");

    const underOut = await runView(underCart, "Check my ₹400 budget.", 400);
    expect(underOut.assistantResponse).toContain("within your ₹400.00 budget (₹128.00 remaining)");

    // Suggestion-only MODIFY_CART must NOT mutate cart.
    const suggestOrch = new AgentOrchestrator(
      makeProvider([{ intentType: "MODIFY_CART", maxBudget: 400 }]),
    );
    const callTool = vi.fn(async () => ({
      success: true,
      data: { valid: true, errors: [], warnings: [], cart: overCart },
      trace: {
        toolName: "view_cart" as const,
        arguments: {},
        startedAt: new Date().toISOString(),
        durationMs: 5,
        success: true,
      },
    }));
    const suggestOut = await suggestOrch.runTurn({
      message: "Can you suggest a way to bring my cart within ₹400? Don't change the cart yet.",
      userProfile: profile,
      context: createEmptyConversationContext(),
      mcpClient: { callTool, close: async () => undefined },
    });
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(suggestOut.assistantResponse).toContain("exceeds your ₹400.00 budget by ₹416.00");
  });
});

describe("Issue 3 — Confirmed atomic cart replacement", () => {
  it("replaces cart item atomically ONLY when confirmed and reports new total", async () => {
    const oldCart = makeCart(3, 272);
    const replacedCart = makeCart(1, 272, "D1819", "Paneer Butter Masala (Large)");
    const replaceSpy = vi.fn(async () => replacedCart);

    const ctx = createEmptyConversationContext();
    ctx.lastDishes = [
      {
        sourceId: "D1819",
        restaurantSourceId: "R073",
        name: "Paneer Butter Masala (Large)",
        price: 272,
        vegType: "veg",
        jainFriendly: false,
        spiceLevel: 1,
        allergens: [],
      },
    ];
    ctx.lastReferencedDishSourceId = "D1819";

    const orch = new AgentOrchestrator(makeProvider([{ intentType: "MODIFY_CART" }]));
    const out = await orch.runTurn({
      message: "Replace the existing dish with this option. Confirm the new cart total.",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: [], defaultBudget: 1000 },
      context: ctx,
      replaceCartItem: replaceSpy,
      mcpClient: {
        callTool: vi.fn(async () => ({
          success: true,
          data: { valid: true, errors: [], warnings: [], cart: oldCart },
          trace: {
            toolName: "view_cart" as const,
            arguments: {},
            startedAt: new Date().toISOString(),
            durationMs: 5,
            success: true,
          },
        })),
        close: async () => undefined,
      },
    });

    expect(replaceSpy).toHaveBeenCalledWith("item-uuid-1", "D1819", 1);
    expect(out.status).toBe("COMPLETED");
    expect(out.assistantResponse).toContain(
      "Replaced Mysore Masala Dosa (Regular) with 1 × Paneer Butter Masala (Large)",
    );
    expect(out.assistantResponse).toContain("Total: ₹272.00 INR");
  });
});

describe("Issue 4 — Strict max rating, restaurant selection & ambiguous cart updates", () => {
  it("parses exclusive and inclusive upper-bound rating phrases accurately", () => {
    expect(parseStrictMaxRating("restaurants with a rating below 4 stars")).toEqual({
      maxRating: 4,
      exclusive: true,
    });
    expect(parseStrictMaxRating("under 3.5 stars please")).toEqual({
      maxRating: 3.5,
      exclusive: true,
    });
    expect(parseStrictMaxRating("less than 4.0 rating")).toEqual({
      maxRating: 4,
      exclusive: true,
    });
    expect(parseStrictMaxRating("at most 4 stars")).toEqual({
      maxRating: 4,
      exclusive: false,
    });
    expect(parseStrictMaxRating("rating above 4 stars")).toBeNull();
  });

  it("enforces strict maxRatingExclusive + minSpice on SEARCH_RESTAURANTS and adds shortfall note", async () => {
    const provider = makeProvider([
      {
        intentType: "SEARCH_RESTAURANTS",
        city: "Bengaluru",
        diet: "veg",
        spicePreference: "spicy",
        // Simulate LLM mistakenly setting minRating alongside maxRating
        minRating: 4,
        maxRating: 4,
      },
      // Next turn: LLM returns CLARIFICATION_REQUIRED for "from these restaurants..."
      { intentType: "CLARIFICATION_REQUIRED" },
      // Third turn: dish follow-up should still inherit maxRating < 4.0 and spicy
      { intentType: "SEARCH_DISHES" },
    ]);

    const callTool = vi.fn(async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === "search_restaurants") {
        return {
          success: true,
          data: [
            {
              id: "r115",
              sourceId: "R115",
              name: "Urban Point 115",
              city: "Bengaluru",
              cuisine: "Chinese",
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              rating: 3.9,
              openHours: "09:00-23:00",
              isOpen: true,
              priceBand: 2,
              avgPrepMinutes: 15,
              eta: {
                preparationMinutes: 15,
                travelMinutes: 10,
                totalEtaMinutes: 25,
                straightLineDistanceKm: 2,
                roadDistanceKm: 2.6,
                coordinateSource: "city_default",
                assumedSpeedKmh: 25,
                roadDistanceMultiplier: 1.3,
              },
            },
            {
              id: "r097",
              sourceId: "R097",
              name: "Dosa Junction 97",
              city: "Bengaluru",
              cuisine: "North Indian",
              description: "",
              latitude: 12.9,
              longitude: 77.6,
              rating: 3.8,
              openHours: "09:00-23:00",
              isOpen: true,
              priceBand: 2,
              avgPrepMinutes: 18,
              eta: {
                preparationMinutes: 18,
                travelMinutes: 10,
                totalEtaMinutes: 28,
                straightLineDistanceKm: 2,
                roadDistanceKm: 2.6,
                coordinateSource: "city_default",
                assumedSpeedKmh: 25,
                roadDistanceMultiplier: 1.3,
              },
            },
          ],
          trace: {
            toolName: "search_restaurants" as const,
            arguments: args,
            startedAt: new Date().toISOString(),
            durationMs: 4,
            success: true,
          },
        };
      }
      if (toolName === "get_menu") {
        return {
          success: true,
          data: [
            {
              id: "d2857",
              sourceId: "D2857",
              restaurantId: "r115",
              restaurantSourceId: "R115",
              restaurantName: "Urban Point 115",
              restaurantCity: "Bengaluru",
              restaurantIsOpen: true,
              name: "Schezwan Fried Rice (Regular)",
              vegType: "veg",
              jainFriendly: false,
              spiceLevel: 5,
              price: 272,
              prepMinutes: 12,
              rating: 4.4,
              allergens: [],
            },
          ],
          trace: {
            toolName: "get_menu" as const,
            arguments: args,
            startedAt: new Date().toISOString(),
            durationMs: 4,
            success: true,
          },
        };
      }
      return {
        success: true,
        data: makeCart(1, 272, "D2857", "Schezwan Fried Rice (Regular)"),
        trace: {
          toolName: "add_to_cart" as const,
          arguments: args,
          startedAt: new Date().toISOString(),
          durationMs: 4,
          success: true,
        },
      };
    });

    const orch = new AgentOrchestrator(provider);
    const mcpClient: McpToolClient = { callTool, close: async () => undefined };
    const profile = { city: "Bengaluru", diet: "veg" as const, allergens: [], defaultBudget: 1000 };

    const turn1 = await orch.runTurn({
      message:
        "Show me five restaurants in Bengaluru that serve spicy vegetarian food and have a rating below 4 stars.",
      userProfile: profile,
      context: createEmptyConversationContext(),
      mcpClient,
    });
    expect(turn1.status).toBe("COMPLETED");
    expect(turn1.context.conversationalMaxRating).toBe(4);
    expect(turn1.context.conversationalMaxRatingExclusive).toBe(true);
    expect(turn1.assistantResponse).toContain("rating < 4.0");
    expect(turn1.assistantResponse).toContain("Only 2 matching restaurants found in the dataset.");
    const restArgs = callTool.mock.calls.find(([n]) => n === "search_restaurants")?.[1];
    expect(restArgs?.maxRating).toBe(4);
    expect(restArgs?.maxRatingExclusive).toBe(true);
    expect(restArgs?.minRating).toBeUndefined();
    expect(restArgs?.minSpice).toBe(4);
    expect(restArgs?.maxSpice).toBe(5);

    // Inject a 4.0 restaurant into lastRestaurants to prove defense-in-depth filtering.
    const ctxWithEdge = {
      ...turn1.context,
      lastRestaurants: [
        { ...turn1.context.lastRestaurants[0]!, sourceId: "R055", name: "Edge 4.0", rating: 4.0 },
        ...turn1.context.lastRestaurants,
      ],
    };
    const turn2 = await orch.runTurn({
      message:
        "From these restaurants, choose the best matching restaurant and add one suitable spicy vegetarian dish from that restaurant to my cart.",
      userProfile: profile,
      context: ctxWithEdge,
      mcpClient,
    });
    expect(turn2.status).toBe("COMPLETED");
    expect(turn2.assistantResponse).toContain("Urban Point 115");
    expect(turn2.assistantResponse).not.toContain("Edge 4.0");
    expect(turn2.context.lastReferencedDishSourceId).toBe("D2857");
    expect(callTool.mock.calls.some(([n]) => n === "add_to_cart")).toBe(true);

    // Turn 3: SEARCH_DISHES inherits maxRating < 4.0 and spicy preference
    await orch.runTurn({
      message: "Show me more options.",
      userProfile: profile,
      context: turn2.context,
      mcpClient,
    });
    const dishSearchArgs = callTool.mock.calls
      .filter(([n]) => n === "search_restaurants")
      .at(-1)?.[1];
    expect(dishSearchArgs?.maxRating).toBe(4);
    expect(dishSearchArgs?.maxRatingExclusive).toBe(true);
    expect(dishSearchArgs?.minSpice).toBe(4);
  });

  it("asks for clarification when increasing quantity on a multi-item cart without a dish reference", async () => {
    const multiCart = makeCart(1, 200, "D1", "Dish One");
    multiCart.items.push({
      ...multiCart.items[0]!,
      id: "item-uuid-2",
      dishId: "dish-uuid-2",
      dishSourceId: "D2",
      dishName: "Dish Two",
    });
    multiCart.itemCount = 2;
    multiCart.totalQuantity = 2;
    multiCart.subtotal = 400;

    const callTool = vi.fn(async () => ({
      success: true,
      data: { valid: true, errors: [], warnings: [], cart: multiCart },
      trace: {
        toolName: "view_cart" as const,
        arguments: {},
        startedAt: new Date().toISOString(),
        durationMs: 3,
        success: true,
      },
    }));

    const orch = new AgentOrchestrator(makeProvider([{ intentType: "MODIFY_CART", quantity: 2 }]));
    const out = await orch.runTurn({
      message: "Increase the quantity to two.",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: [], defaultBudget: 1000 },
      context: createEmptyConversationContext(),
      mcpClient: { callTool, close: async () => undefined },
    });
    expect(out.status).toBe("CLARIFICATION_REQUIRED");
    expect(out.pendingClarification?.reason).toBe("AMBIGUOUS_CART_ITEM");
    expect(out.pendingClarification?.options).toEqual(["Dish One", "Dish Two"]);
    expect(callTool).toHaveBeenCalledTimes(1);
  });
});
