import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { LlmProvider } from "@twiggy/agent-core";
import express from "express";
import { getActiveSseConnectionCount, MAX_SSE_CONNECTIONS_PER_USER } from "../src/common/sse.js";
import { errorHandler } from "../src/middleware/error-handler.js";
import { AgentService } from "../src/modules/agent/agent.service.js";
import { orderEventBus } from "../src/modules/orders/order-events.js";
import { OrderLifecycleService } from "../src/modules/orders/order-lifecycle.service.js";
import { createAgentRouter } from "../src/routes/agent.routes.js";
import { authRouter } from "../src/routes/auth.routes.js";
import { cartRouter } from "../src/routes/cart.routes.js";
import { ordersRouter } from "../src/routes/orders.routes.js";

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
if (!testDbUrl) {
  throw new Error("TEST_DATABASE_URL is required for streaming integration tests.");
}
process.env.DATABASE_URL = testDbUrl;

function parseSseText(
  raw: string,
): Array<{ id?: string; event?: string; data: Record<string, unknown> }> {
  const out: Array<{ id?: string; event?: string; data: Record<string, unknown> }> = [];
  for (const block of raw.replace(/\r\n/g, "\n").split("\n\n")) {
    if (!block.trim() || block.startsWith(":")) continue;
    let id: string | undefined;
    let event: string | undefined;
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("id: ")) id = line.slice(4);
      else if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data = line.slice(6);
    }
    if (data) {
      out.push({ id, event, data: JSON.parse(data) });
    }
  }
  return out;
}

describe("Phase 12: Live SSE Streaming & Order Events (PostgreSQL)", () => {
  let prisma: PrismaClient;
  let server: Server;
  let baseUrl: string;
  let userAToken = "";
  let userAId = "";
  let userBToken = "";
  let userBId = "";
  let sampleDishSourceId = "";

  const mockStreamingProvider: LlmProvider = {
    model: "mock-stream",
    async generateStructured() {
      return {
        data: {
          intentType: "GENERAL_FOOD_QUERY",
          confidence: 0.99,
          allergens: [],
          uncertainAllergens: [],
          budgetScope: "unspecified",
          explicitBudgetOverride: false,
          keywords: [],
          missingInformation: [],
        } as never,
        usage: {},
        latencyMs: 3,
        model: "mock-stream",
      };
    },
    async generateText() {
      return { data: "Fallback text", usage: {}, latencyMs: 1, model: "mock-stream" };
    },
    async *generateTextStream() {
      yield "Hello ";
      yield "from stream!";
      return {
        data: "Hello from stream!",
        usage: { totalTokens: 12 },
        latencyMs: 5,
        model: "mock-stream",
      };
    },
  };

  beforeAll(async () => {
    prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
    const app = express();
    app.use(express.json());
    app.use("/api/auth", authRouter);
    app.use("/api/cart", cartRouter);
    app.use("/api/orders", ordersRouter);
    app.use(
      "/api/agent",
      createAgentRouter(
        () =>
          new AgentService(prisma, {
            llmProvider: mockStreamingProvider,
            mcpClientFactory: () => ({
              callTool: async () => ({
                success: false,
                error: { code: "NOT_USED", message: "not used" },
                trace: {
                  toolName: "view_cart",
                  arguments: {},
                  startedAt: new Date().toISOString(),
                  durationMs: 0,
                  success: false,
                },
              }),
              close: async () => undefined,
            }),
          }),
      ),
    );
    app.use(errorHandler);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const registerUser = async (email: string, name: string) => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          password: "StrongPassword123!",
          city: "Bengaluru",
          diet: "nonveg",
          allergens: [],
          defaultBudget: 1000,
        }),
      });
      const json = (await res.json()) as { data: { token: string; user: { id: string } } };
      return json.data;
    };

    const userA = await registerUser(`p12-a-${Date.now()}@example.com`, "Stream User A");
    userAToken = userA.token;
    userAId = userA.user.id;
    const userB = await registerUser(`p12-b-${Date.now()}@example.com`, "Stream User B");
    userBToken = userB.token;
    userBId = userB.user.id;

    const dish = await prisma.dish.findFirstOrThrow({
      where: { restaurant: { city: "Bengaluru", isOpen: true } },
      select: { sourceId: true },
    });
    sampleDishSourceId = dish.sourceId;
  });

  afterAll(async () => {
    orderEventBus.clearAll();
    if (userAId || userBId) {
      const ids = [userAId, userBId].filter(Boolean);
      await prisma.order.deleteMany({ where: { userId: { in: ids } } });
      await prisma.orderConfirmation.deleteMany({ where: { userId: { in: ids } } });
      await prisma.cart.deleteMany({ where: { userId: { in: ids } } });
      await prisma.conversation.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await prisma.$disconnect();
  });

  it("rejects unauthenticated SSE requests with 401", async () => {
    const res1 = await fetch(`${baseUrl}/api/orders/00000000-0000-0000-0000-000000000000/events`);
    expect(res1.status).toBe(401);

    const res2 = await fetch(
      `${baseUrl}/api/agent/conversations/00000000-0000-0000-0000-000000000000/messages/stream`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "hi" }),
      },
    );
    expect(res2.status).toBe(401);
  });

  it("streams genuine incremental chat events via SSE and persists final message", async () => {
    const convRes = await fetch(`${baseUrl}/api/agent/conversations`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userAToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const convJson = (await convRes.json()) as { data: { id: string } };
    const conversationId = convJson.data.id;

    const streamRes = await fetch(
      `${baseUrl}/api/agent/conversations/${conversationId}/messages/stream`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${userAToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Tell me something tasty" }),
      },
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get("content-type")).toContain("text/event-stream");

    const text = await streamRes.text();
    const events = parseSseText(text);
    const types = events.map((e) => e.event);
    expect(types).toEqual([
      "stream.started",
      "assistant.delta",
      "assistant.delta",
      "assistant.completed",
    ]);
    expect((events[1]!.data.payload as { delta: string }).delta).toBe("Hello ");
    expect((events[2]!.data.payload as { delta: string }).delta).toBe("from stream!");
    expect((events[3]!.data.payload as { assistantResponse: string }).assistantResponse).toBe(
      "Hello from stream!",
    );
    expect(getActiveSseConnectionCount(userAId)).toBe(0);
  });

  it("enforces cross-user isolation, emits post-commit order transitions, skips failed tx, and closes on terminal status", async () => {
    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userAToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dishId: sampleDishSourceId, quantity: 1 }),
    });
    const previewRes = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userAToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const previewJson = (await previewRes.json()) as { data: { confirmationId: string } };
    const placeRes = await fetch(`${baseUrl}/api/orders/place`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userAToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ confirmationId: previewJson.data.confirmationId }),
    });
    const placeJson = (await placeRes.json()) as { data: { id: string } };
    const orderId = placeJson.data.id;

    // Cross-user subscription must return 404 without opening SSE stream
    const crossUserRes = await fetch(`${baseUrl}/api/orders/${orderId}/events`, {
      headers: { Authorization: `Bearer ${userBToken}` },
    });
    expect(crossUserRes.status).toBe(404);

    // Subscribe as owner User A
    const controller = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/orders/${orderId}/events`, {
      headers: { Authorization: `Bearer ${userAToken}` },
      signal: controller.signal,
    });
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder("utf-8");
    let rawReceived = "";
    const readPump = (async () => {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        rawReceived += decoder.decode(value, { stream: true });
      }
    })();

    // Give subscription a brief beat to receive order.connected
    await new Promise((r) => setTimeout(r, 80));
    const lifecycle = new OrderLifecycleService(prisma);

    // Failed transition (PLACED -> DELIVERED invalid) must NOT emit any event
    await expect(
      lifecycle.transitionOrder({ orderId, toStatus: "DELIVERED", actor: "simulator" }),
    ).rejects.toThrow();

    // Valid commit: PLACED -> ACCEPTED -> CANCELLED (terminal closes SSE!)
    await lifecycle.acceptOrder(orderId);
    await lifecycle.cancelOrder(userAId, orderId, "Integration test done");
    await readPump;

    const events = parseSseText(rawReceived);
    expect(events.map((e) => e.event)).toEqual([
      "order.connected",
      "order.status_changed",
      "order.status_changed",
      "order.completed",
    ]);
    expect((events[1]!.data.payload as { toStatus: string }).toStatus).toBe("ACCEPTED");
    expect((events[2]!.data.payload as { toStatus: string }).toStatus).toBe("CANCELLED");
    expect((events[3]!.data.payload as { finalStatus: string }).finalStatus).toBe("CANCELLED");
    expect(getActiveSseConnectionCount(userAId)).toBe(0);
    controller.abort();
  });

  it("enforces per-user SSE connection limit", async () => {
    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userBToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dishId: sampleDishSourceId, quantity: 1 }),
    });
    const prev = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userBToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const prevJson = (await prev.json()) as { data: { confirmationId: string } };
    const ord = await fetch(`${baseUrl}/api/orders/place`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userBToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ confirmationId: prevJson.data.confirmationId }),
    });
    const ordJson = (await ord.json()) as { data: { id: string } };

    const controllers: AbortController[] = [];
    const responses: Response[] = [];
    try {
      for (let i = 0; i < MAX_SSE_CONNECTIONS_PER_USER; i += 1) {
        const c = new AbortController();
        controllers.push(c);
        const r = await fetch(`${baseUrl}/api/orders/${ordJson.data.id}/events`, {
          headers: { Authorization: `Bearer ${userBToken}` },
          signal: c.signal,
        });
        expect(r.status).toBe(200);
        responses.push(r);
      }
      const blocked = await fetch(`${baseUrl}/api/orders/${ordJson.data.id}/events`, {
        headers: { Authorization: `Bearer ${userBToken}` },
      });
      expect(blocked.status).toBe(429);
    } finally {
      for (const c of controllers) c.abort();
      for (const r of responses) {
        await r.body?.cancel().catch(() => undefined);
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(getActiveSseConnectionCount(userBId)).toBe(0);
  });
});
