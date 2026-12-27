import { describe, expect, it, vi } from "vitest";
import { createEmptyConversationContext } from "../src/conversation-manager.js";
import { GeminiProvider, type GeminiClientLike, type LlmProvider } from "../src/gemini-provider.js";
import type { McpToolClient } from "../src/mcp-client.js";
import { AgentOrchestrator, type OrchestratorStreamEvent } from "../src/orchestrator.js";

describe("GeminiProvider real streaming", () => {
  it("streams genuine incremental chunks from generateContentStream", async () => {
    const client: GeminiClientLike = {
      models: {
        generateContent: vi.fn(),
        async *generateContentStream() {
          await Promise.resolve();
          yield { text: "Hello " };
          yield { text: "world" };
          yield {
            text: "!",
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5, totalTokenCount: 15 },
          };
        },
      } as unknown as GeminiClientLike["models"],
    };
    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: "gemini-3.8-flash",
        fallbackModels: [],
        timeoutMs: 5_000,
        maxRetries: 1,
        maxOutputTokens: 256,
      },
      { client, sleep: async () => undefined },
    );

    const chunks: string[] = [];
    const gen = provider.generateTextStream({
      systemInstruction: "sys",
      userPrompt: "hi",
    });
    let step = await gen.next();
    while (!step.done) {
      chunks.push(step.value);
      step = await gen.next();
    }

    expect(chunks).toEqual(["Hello ", "world", "!"]);
    expect(step.value.data).toBe("Hello world!");
    expect(step.value.usage.totalTokens).toBe(15);
  });

  it("does NOT retry after emitting partial chunks to prevent duplicated text", async () => {
    const streamFn = vi.fn(async function* () {
      yield { text: "Partial " };
      throw Object.assign(new Error("Service unavailable"), { status: 503 });
    });
    const client: GeminiClientLike = {
      models: {
        generateContent: vi.fn(),
        generateContentStream: streamFn,
      },
    };
    const provider = new GeminiProvider(
      {
        apiKey: "test-key",
        model: "gemini-3.8-flash",
        fallbackModels: ["gemini-3.5-flash-lite"],
        timeoutMs: 5_000,
        maxRetries: 2,
        maxOutputTokens: 256,
      },
      { client, sleep: async () => undefined },
    );

    const chunks: string[] = [];
    await expect(async () => {
      for await (const c of provider.generateTextStream({
        systemInstruction: "sys",
        userPrompt: "hi",
      })) {
        chunks.push(c);
      }
    }).rejects.toThrow(/503/);
    expect(chunks).toEqual(["Partial "]);
    expect(streamFn).toHaveBeenCalledTimes(1);
  });
});

describe("AgentOrchestrator streaming events & cancellation", () => {
  it("emits tool.started and tool.completed events around MCP calls", async () => {
    const provider: LlmProvider = {
      model: "mock",
      async generateStructured() {
        return {
          data: {
            intentType: "SEARCH_RESTAURANTS",
            confidence: 0.99,
            allergens: [],
            uncertainAllergens: [],
            budgetScope: "unspecified",
            explicitBudgetOverride: false,
            keywords: [],
            missingInformation: [],
          } as never,
          usage: {},
          latencyMs: 5,
          model: "mock",
        };
      },
      async generateText() {
        return { data: "ok", usage: {}, latencyMs: 1, model: "mock" };
      },
    };

    const mcpClient: McpToolClient = {
      async callTool() {
        return {
          success: true,
          data: [
            {
              id: "r1",
              sourceId: "R001",
              name: "Spice Garden",
              city: "Bengaluru",
              cuisine: "Indian",
              description: "Great",
              latitude: 12.9,
              longitude: 77.6,
              rating: 4.5,
              openHours: "09:00-23:00",
              isOpen: true,
              priceBand: 2,
              avgPrepMinutes: 20,
              eta: {
                preparationMinutes: 20,
                travelMinutes: 10,
                totalEtaMinutes: 30,
                straightLineDistanceKm: 2,
                roadDistanceKm: 2.6,
                coordinateSource: "city_default",
                assumedSpeedKmh: 25,
                roadDistanceMultiplier: 1.3,
              },
            },
          ] as never,
          trace: {
            toolName: "search_restaurants",
            arguments: { city: "Bengaluru" },
            startedAt: new Date().toISOString(),
            durationMs: 12,
            success: true,
          },
        };
      },
      async close() {},
    };

    const events: OrchestratorStreamEvent[] = [];
    const orch = new AgentOrchestrator(provider);
    const out = await orch.runTurn({
      message: "Find restaurants",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: ["peanut"], defaultBudget: 500 },
      context: createEmptyConversationContext(),
      mcpClient,
      onEvent: (ev) => events.push(ev),
    });

    expect(out.status).toBe("COMPLETED");
    expect(events.map((e) => e.type)).toEqual(["tool.started", "tool.completed"]);
    expect(events[0]?.type === "tool.started" && events[0].label).toBe("Searching restaurants");
  });

  it("streams real deltas for GENERAL_FOOD_QUERY and honors AbortSignal", async () => {
    const controller = new AbortController();
    const provider: LlmProvider = {
      model: "mock",
      async generateStructured() {
        return {
          data: {
            intentType: "GENERAL_FOOD_QUERY",
            confidence: 0.9,
            allergens: [],
            uncertainAllergens: [],
            budgetScope: "unspecified",
            explicitBudgetOverride: false,
            keywords: [],
            missingInformation: [],
          } as never,
          usage: {},
          latencyMs: 2,
          model: "mock",
        };
      },
      async generateText() {
        return { data: "unused", usage: {}, latencyMs: 1, model: "mock" };
      },
      async *generateTextStream() {
        yield "Try ";
        yield "masala dosa!";
        return {
          data: "Try masala dosa!",
          usage: { totalTokens: 8 },
          latencyMs: 10,
          model: "mock",
        };
      },
    };

    const events: OrchestratorStreamEvent[] = [];
    const orch = new AgentOrchestrator(provider);
    const out = await orch.runTurn({
      message: "What is a light South Indian dinner?",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: [], defaultBudget: null },
      context: createEmptyConversationContext(),
      mcpClient: { callTool: vi.fn(), close: async () => undefined },
      signal: controller.signal,
      onEvent: (ev) => events.push(ev),
    });

    expect(out.assistantResponse).toBe("Try masala dosa!");
    expect(events).toEqual([
      { type: "assistant.delta", delta: "Try " },
      { type: "assistant.delta", delta: "masala dosa!" },
    ]);

    // Now test pre-aborted cancellation
    const aborted = new AbortController();
    aborted.abort();
    const cancelledOut = await orch.runTurn({
      message: "Anything",
      userProfile: { city: "Bengaluru", diet: "veg", allergens: [], defaultBudget: null },
      context: createEmptyConversationContext(),
      mcpClient: { callTool: vi.fn(), close: async () => undefined },
      signal: aborted.signal,
    });
    expect(cancelledOut.cancelled).toBe(true);
  });
});
