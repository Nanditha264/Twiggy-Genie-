import { describe, expect, it, vi } from "vitest";
import { createEmptyConversationContext } from "../src/conversation-manager.js";
import type { LlmProvider } from "../src/gemini-provider.js";
import type { McpToolClient } from "../src/mcp-client.js";
import { AgentOrchestrator } from "../src/orchestrator.js";
import {
  hasExplicitNumericEta,
  isExplicitOrderApproval,
  sanitizeSearchKeywords,
} from "../src/safety-policy.js";

describe("Live QA Bug Fixes — regression suite", () => {
  it("strips generic diet/rating/price/delivery filler words while keeping real dish terms", () => {
    expect(
      sanitizeSearchKeywords(["vegetarian", "good", "affordable", "fast delivery", "recommend"]),
    ).toEqual([]);
    expect(sanitizeSearchKeywords(["South Indian", "spicy food"], "South Indian")).toEqual([]);
    expect(sanitizeSearchKeywords(["good paneer tikka", "dosa", "vegetarian"])).toEqual([
      "paneer tikka",
      "dosa",
    ]);
  });

  it("rejects hallucinated maxEta when user did not provide a numeric time limit", () => {
    expect(hasExplicitNumericEta("Find affordable restaurants with fast delivery", 30)).toBe(false);
    expect(hasExplicitNumericEta("Order something that arrives in 30 minutes", 30)).toBe(true);
    expect(hasExplicitNumericEta("Delivery under 25 mins", 25)).toBe(true);
  });

  it("accepts natural confirmation phrase from Test 10", () => {
    expect(isExplicitOrderApproval("Yes, I confirm this exact order. Please place it.")).toBe(true);
    expect(isExplicitOrderApproval("Looks good, thanks")).toBe(false);
  });

  it("prevents keyword pollution and hallucinated maxEta on SEARCH_RESTAURANTS", async () => {
    const provider: LlmProvider = {
      model: "mock",
      async generateStructured() {
        return {
          data: {
            intentType: "SEARCH_RESTAURANTS",
            confidence: 0.95,
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
            uncertainAllergens: [],
            budgetScope: "unspecified",
            explicitBudgetOverride: false,
            keywords: ["vegetarian", "good", "affordable", "fast delivery", "recommend"],
            minRating: 4,
            maxEta: 30,
            missingInformation: [],
          } as never,
          usage: {},
          latencyMs: 5,
          model: "mock",
        };
      },
      async generateText() {
        return { data: "unused", usage: {}, latencyMs: 1, model: "mock" };
      },
    };

    const callTool = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      success: true,
      data: [
        {
          id: "r1",
          sourceId: "R109",
          name: "Urban Junction 109",
          city: "Bengaluru",
          cuisine: "Street Food",
          description: "Fresh street food",
          latitude: 12.9,
          longitude: 77.6,
          rating: 4.4,
          openHours: "09:00-23:00",
          isOpen: true,
          priceBand: 1,
          avgPrepMinutes: 18,
          eta: {
            preparationMinutes: 18,
            travelMinutes: 11,
            totalEtaMinutes: 29,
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
        durationMs: 15,
        success: true,
      },
    }));

    const mcpClient: McpToolClient = { callTool, close: async () => undefined };
    const orch = new AgentOrchestrator(provider);
    const out = await orch.runTurn({
      message:
        "Find me 5 good vegetarian restaurants in Bengaluru. Prefer rating above 4 stars, affordable food, and fast delivery.",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: [], defaultBudget: 1000 },
      context: createEmptyConversationContext(),
      mcpClient,
    });

    expect(out.status).toBe("COMPLETED");
    const passedArgs = callTool.mock.calls[0]?.[1] ?? {};
    expect(passedArgs).not.toHaveProperty("keyword");
    expect(passedArgs).not.toHaveProperty("maxEta");
    expect(passedArgs.sortBy).toBe("eta");
    expect(passedArgs.sortOrder).toBe("asc");
    expect(out.assistantResponse).toContain("Urban Junction 109");
    expect(out.assistantResponse).toContain("price band ₹");
    expect(out.assistantResponse).toContain("Top recommendations:");
    expect(out.toolTrace[0]?.summary).toBe("Found 1 matching restaurant");
  });

  it("scans past first 3 empty restaurants in SEARCH_DISHES to find real matches", async () => {
    const provider: LlmProvider = {
      model: "mock",
      async generateStructured() {
        return {
          data: {
            intentType: "SEARCH_DISHES",
            confidence: 0.95,
            city: "Bengaluru",
            diet: "veg",
            allergens: [],
            uncertainAllergens: [],
            maxBudget: 300,
            budgetScope: "per_item",
            explicitBudgetOverride: true,
            spicePreference: "spicy",
            keywords: [],
            missingInformation: [],
          } as never,
          usage: {},
          latencyMs: 5,
          model: "mock",
        };
      },
      async generateText() {
        return { data: "unused", usage: {}, latencyMs: 1, model: "mock" };
      },
    };

    const callTool = vi.fn(async (toolName: string, args: Record<string, unknown>) => {
      if (toolName === "search_restaurants") {
        return {
          success: true,
          data: ["R001", "R031", "R073", "R085"].map((sourceId) => ({
            id: sourceId,
            sourceId,
            name: `Rest ${sourceId}`,
            city: "Bengaluru",
            cuisine: "South Indian",
            description: "",
            latitude: 12.9,
            longitude: 77.6,
            rating: 4.6,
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
          })),
          trace: {
            toolName: "search_restaurants" as const,
            arguments: args,
            startedAt: new Date().toISOString(),
            durationMs: 10,
            success: true,
          },
        };
      }
      const isMatch = args.restaurantId === "R085";
      return {
        success: true,
        data: isMatch
          ? [
              {
                id: "d1",
                sourceId: "D2114",
                restaurantId: "R085",
                restaurantSourceId: "R085",
                restaurantName: "Rest R085",
                restaurantCity: "Bengaluru",
                restaurantIsOpen: true,
                name: "Mysore Masala Dosa (Regular)",
                vegType: "veg",
                jainFriendly: false,
                spiceLevel: 4,
                price: 272,
                prepMinutes: 15,
                rating: 4.4,
                allergens: [],
              },
            ]
          : [],
        trace: {
          toolName: "get_menu" as const,
          arguments: args,
          startedAt: new Date().toISOString(),
          durationMs: 10,
          success: true,
        },
      };
    });

    const out = await new AgentOrchestrator(provider).runTurn({
      message: "Find spicy vegetarian food under ₹300",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: ["peanut"], defaultBudget: 500 },
      context: createEmptyConversationContext(),
      mcpClient: { callTool, close: async () => undefined },
    });

    expect(out.status).toBe("COMPLETED");
    expect(out.assistantResponse).toContain("Mysore Masala Dosa (Regular)");
    expect(out.assistantResponse).toContain("Best option:");
  });
});
