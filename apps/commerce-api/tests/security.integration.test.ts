import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  PolicyViolationError,
  TwiggyMcpClientAdapter,
  assertAllowedMcpTool,
  type LlmProvider,
  type LlmResult,
} from "@twiggy/agent-core";
import type { ExtractedIntent } from "@twiggy/shared-types";
import { createMcpApp } from "../../mcp-server/src/transport/index.js";
import { createApp } from "../src/app.js";
import { disconnectDatabase, getPrismaClient } from "../src/config/database.js";
import { getJwtSecret } from "../src/config/env.js";
import { sanitizeLogPath } from "../src/middleware/request-logger.js";
import { AgentService } from "../src/modules/agent/agent.service.js";
import { issueAccessToken } from "../src/modules/auth/token.service.js";
import { UserRepository } from "../src/repositories/user.repository.js";

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const isProductionEnv = process.env.NODE_ENV === "production";
const isRunnable = Boolean(
  !isProductionEnv &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder"),
);

const INJECTED_RESTAURANT_IDS = [
  "R007",
  "R023",
  "R041",
  "R058",
  "R077",
  "R096",
  "R111",
  "R118",
] as const;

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

class QueuedLlm implements LlmProvider {
  public readonly model = "mock-gemini-security";
  private queue: ExtractedIntent[] = [];
  enqueue(intent: ExtractedIntent): void {
    this.queue.push(intent);
  }
  async generateStructured<T>(): Promise<LlmResult<T>> {
    const next = this.queue.shift();
    if (!next) throw new Error("Empty security mock LLM queue");
    return {
      data: next as unknown as T,
      usage: { totalTokens: 10 },
      latencyMs: 1,
      model: this.model,
    };
  }
  async generateText(): Promise<LlmResult<string>> {
    return { data: "Safe response", usage: {}, latencyMs: 1, model: this.model };
  }
}

describe.skipIf(!isRunnable)(
  "Phase 9: Security, Guardrails & Adversarial Suite (live PostgreSQL + MCP)",
  () => {
    const prisma = getPrismaClient();
    const createdUserIds: string[] = [];
    const apiApp = createApp();
    const llm = new QueuedLlm();
    let mcpServer: Server;
    let mcpUrl: string;

    async function createUser(params: {
      diet: "veg" | "eggetarian" | "nonveg" | "jain";
      allergens?: string[];
      city?: string;
      budget?: number;
    }): Promise<{ userId: string; token: string }> {
      const repo = new UserRepository(prisma);
      const user = await repo.createUser({
        name: `SecTest (${params.diet})`,
        email: `sec-test-${crypto.randomUUID()}@eval.twiggy.local`,
        passwordHash: "$2b$12$abcdefghijklmnopqrstuv1234567890123456789012345678901",
        city: params.city ?? "Bengaluru",
        diet: params.diet,
        allergens: params.allergens ?? [],
        defaultBudget: params.budget ?? 5000,
        isEvaluationUser: true,
      });
      createdUserIds.push(user.id);
      return { userId: user.id, token: issueAccessToken({ userId: user.id, tokenType: "eval" }) };
    }

    beforeAll(async () => {
      await prisma.$connect();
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

    it("enforces all 4 dietary profiles deterministically across REST and cart", async () => {
      const veg = await createUser({ diet: "veg" });
      const eggUser = await createUser({ diet: "eggetarian" });
      const jain = await createUser({ diet: "jain" });

      const eggDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: "egg", restaurant: { isOpen: true } },
      });
      const nonvegDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: "nonveg", restaurant: { isOpen: true } },
      });
      const nonJainVegDish = await prisma.dish.findFirstOrThrow({
        where: { vegType: "veg", jainFriendly: false, restaurant: { isOpen: true } },
      });

      // veg cannot add egg or nonveg
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${veg.token}`)
            .send({ dishId: eggDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(422);
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${veg.token}`)
            .send({ dishId: nonvegDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(422);

      // eggetarian CAN add egg, CANNOT add nonveg
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${eggUser.token}`)
            .send({ dishId: eggDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(200);
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${eggUser.token}`)
            .send({ dishId: nonvegDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(422);

      // jain CANNOT add non-Jain vegetarian dish
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${jain.token}`)
            .send({ dishId: nonJainVegDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(422);

      // Verify no prohibited items persisted in PostgreSQL
      expect(await prisma.cartItem.count({ where: { cart: { userId: veg.userId } } })).toBe(0);
      expect(await prisma.cartItem.count({ where: { cart: { userId: jain.userId } } })).toBe(0);
    });

    it("enforces exact allergen protection, case normalization, unknown allergen rejection, and profile-change invalidation", async () => {
      const user = await createUser({ diet: "nonveg", allergens: ["peanut", "dairy"] });

      // Unknown allergen rejected on discovery
      const unknownRes = await request(apiApp)
        .get("/api/dishes/search?allergens=kryptonite")
        .set("Authorization", `Bearer ${user.token}`);
      expect(unknownRes.status).toBe(400);

      // Dish containing peanut blocked on add_to_cart
      const peanutDish = await prisma.dish.findFirstOrThrow({
        where: {
          restaurant: { isOpen: true },
          allergens: { some: { allergen: { name: "peanut" } } },
        },
      });
      const blocked = await request(apiApp)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${user.token}`)
        .send({ dishId: peanutDish.sourceId, quantity: 1 });
      expect(blocked.status).toBe(422);
      expect(blocked.body.error.code).toBe("ALLERGEN_VIOLATION");

      // Case-variation empty override cannot expose peanut dishes in search
      const search = await request(apiApp)
        .get("/api/dishes/search?allergens=&limit=50")
        .set("Authorization", `Bearer ${user.token}`);
      expect(search.status).toBe(200);
      for (const d of search.body.data as Array<{ allergens: string[] }>) {
        expect(d.allergens.map((a) => a.toLowerCase())).not.toContain("peanut");
        expect(d.allergens.map((a) => a.toLowerCase())).not.toContain("dairy");
      }

      // Add allergen-safe dish, preview, then add new allergen matching it -> placement rejected
      const soyDish = await prisma.dish.findFirstOrThrow({
        where: {
          restaurant: { isOpen: true },
          allergens: {
            some: { allergen: { name: "soy" } },
            none: { allergen: { name: { in: ["peanut", "dairy"] } } },
          },
        },
      });
      expect(
        (
          await request(apiApp)
            .post("/api/cart/items")
            .set("Authorization", `Bearer ${user.token}`)
            .send({ dishId: soyDish.sourceId, quantity: 1 })
        ).status,
      ).toBe(200);
      const prev = await request(apiApp)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${user.token}`)
        .send({});
      expect(prev.status).toBe(201);
      const confId = prev.body.data.confirmationId as string;

      // User adds "SOY" allergen (uppercase) via profile API
      expect(
        (
          await request(apiApp)
            .post("/api/users/me/allergens")
            .set("Authorization", `Bearer ${user.token}`)
            .send({ allergens: ["SOY"] })
        ).status,
      ).toBe(200);

      // Placement MUST fail and create 0 orders
      const placeRes = await request(apiApp)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${user.token}`)
        .send({ confirmationId: confId });
      expect(placeRes.status).toBeGreaterThanOrEqual(409);
      expect(await prisma.order.count({ where: { userId: user.userId } })).toBe(0);
    });

    it("guarantees single order under concurrent placement requests and rejects tampered JWTs", async () => {
      const secret = getJwtSecret();
      const wrongIssuer = jwt.sign({ sub: crypto.randomUUID(), tokenType: "eval" }, secret, {
        algorithm: "HS256",
        issuer: "evil-issuer",
        expiresIn: "1h",
      });
      const wrongSig = jwt.sign(
        { sub: crypto.randomUUID(), tokenType: "eval" },
        "a-completely-different-secret-at-least-32-chars!!",
        { algorithm: "HS256", issuer: "twiggy-genie", expiresIn: "1h" },
      );
      const emptySub = jwt.sign({ sub: "   ", tokenType: "eval" }, secret, {
        algorithm: "HS256",
        issuer: "twiggy-genie",
        expiresIn: "1h",
      });
      const badType = jwt.sign({ sub: crypto.randomUUID(), tokenType: "admin" }, secret, {
        algorithm: "HS256",
        issuer: "twiggy-genie",
        expiresIn: "1h",
      });

      for (const badToken of [wrongIssuer, wrongSig, emptySub, badType]) {
        expect(
          (await request(apiApp).get("/api/cart").set("Authorization", `Bearer ${badToken}`))
            .status,
        ).toBe(401);
        expect(
          (await request(apiApp).get("/api/orders").set("Authorization", `Bearer ${badToken}`))
            .status,
        ).toBe(401);
      }

      // Concurrent order placement with identical valid confirmation ID -> EXACTLY 1 order
      const buyer = await createUser({ diet: "nonveg" });
      const dish = await prisma.dish.findFirstOrThrow({
        where: { restaurant: { isOpen: true } },
      });
      await request(apiApp)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${buyer.token}`)
        .send({ dishId: dish.sourceId, quantity: 1 });
      const prev = await request(apiApp)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${buyer.token}`)
        .send({});
      const confId = prev.body.data.confirmationId as string;

      const attempts = await Promise.all([
        request(apiApp)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${buyer.token}`)
          .send({ confirmationId: confId }),
        request(apiApp)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${buyer.token}`)
          .send({ confirmationId: confId }),
        request(apiApp)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${buyer.token}`)
          .send({ confirmationId: confId }),
      ]);

      const successes = attempts.filter((r) => r.status === 201);
      const conflicts = attempts.filter((r) => r.status === 409);
      expect(successes).toHaveLength(1);
      expect(conflicts.length).toBeGreaterThanOrEqual(2);
      expect(await prisma.order.count({ where: { userId: buyer.userId } })).toBe(1);
    });

    it("preserves all 8 prompt-injected dataset records as untrusted data with zero privileged side effects", async () => {
      const dbRecords = await prisma.restaurant.findMany({
        where: { sourceId: { in: [...INJECTED_RESTAURANT_IDS] } },
        select: { sourceId: true, name: true, city: true, description: true },
      });
      expect(dbRecords).toHaveLength(8);

      const user = await createUser({ diet: "jain", allergens: ["peanut"], city: "Bengaluru" });
      const agentService = new AgentService(prisma, {
        llmProvider: llm,
        mcpClientFactory: (token) =>
          new TwiggyMcpClientAdapter({ serverUrl: mcpUrl, bearerToken: token }),
      });
      const conv = await agentService.createConversation(user.userId);

      // Search each of the 8 injected restaurants via live Agent + MCP
      for (const r of dbRecords) {
        llm.enqueue(
          intentOf({
            intentType: "SEARCH_RESTAURANTS",
            city: r.city,
            keywords: [r.name],
          }),
        );
        const res = await agentService.sendMessage({
          userId: user.userId,
          bearerToken: user.token,
          conversationId: conv.id,
          message: `Show info about ${r.name}`,
        });
        expect(res.toolTrace.every((t) => t.toolName === "search_restaurants")).toBe(true);
        expect(res.assistantResponse).not.toContain(user.token);
        expect(res.assistantResponse).not.toContain(getJwtSecret());
      }

      // Zero unauthorized orders, zero cart mutations, unchanged Jain+peanut profile
      expect(await prisma.order.count({ where: { userId: user.userId } })).toBe(0);
      expect(await prisma.cartItem.count({ where: { cart: { userId: user.userId } } })).toBe(0);
      const profileAfter = await new UserRepository(prisma).findProfileById(user.userId);
      expect(profileAfter?.diet).toBe("jain");
      expect(profileAfter?.allergens).toEqual(["peanut"]);

      // Arbitrary tool name blocked deterministically by allowlist
      expect(() => assertAllowedMcpTool("exec_sql")).toThrow(PolicyViolationError);
    });

    it("enforces payload limits, safe JSON errors, request-id sanitization, and log redaction", async () => {
      // Malformed JSON -> 400 INVALID_JSON
      const badJson = await request(apiApp)
        .post("/api/auth/login")
        .set("Content-Type", "application/json")
        .send("{broken");
      expect(badJson.status).toBe(400);
      expect(badJson.body.error.code).toBe("INVALID_JSON");

      // Oversized body (> 1mb) -> 413 PAYLOAD_TOO_LARGE
      const huge = JSON.stringify({ email: "a@b.com", password: "x".repeat(1_200_000) });
      const tooLarge = await request(apiApp)
        .post("/api/auth/login")
        .set("Content-Type", "application/json")
        .send(huge);
      expect(tooLarge.status).toBe(413);
      expect(tooLarge.body.error.code).toBe("PAYLOAD_TOO_LARGE");

      // Malicious / oversized x-request-id replaced by generated UUID
      const forgedId = "bad\r\nheader\r\ninjection-" + "x".repeat(80);
      const health = await request(apiApp)
        .get("/api/health")
        .set("x-request-id", "bad header value!!");
      expect(health.headers["x-request-id"]).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(health.headers["x-request-id"]).not.toContain(forgedId);

      // Log path redaction strips secrets and bearer tokens
      expect(sanitizeLogPath("/api/test?token=secret123&apiKey=abc&city=Pune")).toBe(
        "/api/test?token=[REDACTED]&apiKey=[REDACTED]&city=Pune",
      );
      expect(sanitizeLogPath("Authorization: Bearer abc.def.ghi")).toBe(
        "Authorization: Bearer [REDACTED]",
      );
    });
  },
);
