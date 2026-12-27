import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import request from "supertest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CartService,
  DiscoveryService,
  OrdersService,
  UserRepository,
  disconnectDatabase,
  getPrismaClient,
  issueAccessToken,
  verifyAccessToken,
} from "@twiggy/commerce-api";
import { REQUIRED_MCP_TOOLS } from "@twiggy/shared-types";
import { createMcpApp } from "../src/transport/index.js";

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const isProductionEnv = process.env.NODE_ENV === "production";
const isRunnable = Boolean(
  !isProductionEnv &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder"),
);

describe.skipIf(!isRunnable)(
  "Phase 7: Twiggy MCP Server (Streamable HTTP + live PostgreSQL)",
  () => {
    const prisma = getPrismaClient();
    const createdUserIds: string[] = [];
    let httpServer: Server;
    let mcpUrl: URL;

    async function createTestUserToken(params: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: string;
      budget: number;
    }): Promise<{ userId: string; token: string }> {
      const userRepo = new UserRepository(prisma);
      const user = await userRepo.createUser({
        name: `MCP Test (${params.diet})`,
        email: `mcp-test-${crypto.randomUUID()}@eval.twiggy.local`,
        passwordHash: "$2b$12$abcdefghijklmnopqrstuv1234567890123456789012345678901",
        city: params.city,
        diet: params.diet,
        allergens: params.allergens,
        defaultBudget: params.budget,
        isEvaluationUser: true,
      });
      createdUserIds.push(user.id);
      const token = issueAccessToken({ userId: user.id, tokenType: "eval" });
      return { userId: user.id, token };
    }

    async function connectMcpClient(token: string): Promise<Client> {
      const client = new Client({
        name: "twiggy-mcp-integration-test",
        version: "0.1.0",
      });
      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        },
      });
      await client.connect(transport);
      return client;
    }

    function parseStructured(result: unknown): Record<string, unknown> {
      const r = result as { structuredContent?: Record<string, unknown> };
      expect(r.structuredContent).toBeDefined();
      return r.structuredContent!;
    }

    beforeAll(async () => {
      await prisma.$connect();
      const app = createMcpApp({
        env: {
          NODE_ENV: "test",
          MCP_HOST: "127.0.0.1",
          MCP_PORT: 0,
          MCP_PATH: "/mcp",
          MCP_ALLOWED_ORIGINS: "http://localhost:5173",
        },
        services: {
          discovery: new DiscoveryService(prisma),
          cart: new CartService(prisma),
          orders: new OrdersService(prisma),
        },
      });
      httpServer = await new Promise<Server>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = httpServer.address() as AddressInfo;
      mcpUrl = new URL(`http://127.0.0.1:${addr.port}/mcp`);
    });

    afterAll(async () => {
      if (httpServer) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      if (createdUserIds.length > 0) {
        await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDatabase();
      await prisma.$disconnect();
    });

    it("exposes health endpoint and rejects missing, malformed, invalid, and expired tokens", async () => {
      const baseApp = createMcpApp({
        env: {
          NODE_ENV: "test",
          MCP_HOST: "127.0.0.1",
          MCP_PORT: 0,
          MCP_PATH: "/mcp",
        },
      });
      const health = await request(baseApp).get("/health");
      expect(health.status).toBe(200);
      expect(health.body.data.transport).toBe("streamable-http");
      expect(health.body.data.tools).toEqual([...REQUIRED_MCP_TOOLS]);

      // Unsupported methods return 405
      expect((await request(baseApp).get("/mcp")).status).toBe(405);
      expect((await request(baseApp).delete("/mcp")).status).toBe(405);

      // Missing / malformed / invalid / expired tokens rejected with 401 + WWW-Authenticate
      const missingAuth = await request(baseApp).post("/mcp").send({});
      expect(missingAuth.status).toBe(401);
      expect(missingAuth.headers["www-authenticate"]).toBe("Bearer");
      expect(
        (await request(baseApp).post("/mcp").set("Authorization", "Token xyz").send({})).status,
      ).toBe(401);
      expect(
        (await request(baseApp).post("/mcp").set("Authorization", "Bearer bad.jwt.token").send({}))
          .status,
      ).toBe(401);

      // Malformed JSON returns structured JSON-RPC 400 (no HTML / stack traces)
      const malformedJson = await request(baseApp)
        .post("/mcp")
        .set("Content-Type", "application/json")
        .send("{not-valid-json");
      expect(malformedJson.status).toBe(400);
      expect(malformedJson.body).toMatchObject({
        jsonrpc: "2.0",
        error: { code: -32700 },
      });
      expect(malformedJson.text).not.toContain("SyntaxError");

      const expired = issueAccessToken({
        userId: "00000000-0000-0000-0000-000000000000",
        tokenType: "eval",
        expiresIn: "-10s",
      });
      expect(
        (await request(baseApp).post("/mcp").set("Authorization", `Bearer ${expired}`).send({}))
          .status,
      ).toBe(401);
    });

    it("initializes via official SDK Client, discovers exactly 8 tools, and enforces full safe commerce workflow + isolation", async () => {
      const userA = await createTestUserToken({
        diet: "jain",
        allergens: ["peanut", "dairy"],
        city: "Bengaluru",
        budget: 500,
      });
      const userB = await createTestUserToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 5000,
      });

      const clientA = await connectMcpClient(userA.token);
      const clientB = await connectMcpClient(userB.token);

      try {
        // 1. Tool discovery returns exact 8 tools with schemas
        const listed = await clientA.listTools();
        const names = listed.tools.map((t) => t.name).sort();
        expect(names).toEqual([...REQUIRED_MCP_TOOLS].sort());
        for (const tool of listed.tools) {
          expect(tool.inputSchema).toBeDefined();
          expect(tool.description?.length).toBeGreaterThan(10);
        }

        // 2. search_restaurants — enforces Jain, no peanut/dairy, prompt-injection text kept as data
        const searchRes = parseStructured(
          await clientA.callTool({
            name: "search_restaurants",
            arguments: { city: "Bengaluru", allergens: [], limit: 20 },
          }),
        );
        expect(searchRes.success).toBe(true);
        const restaurants = searchRes.data as Array<{ sourceId: string; description: string }>;
        expect(restaurants.length).toBeGreaterThan(0);

        // Prompt-injection check on R007 (if returned) or direct fetch
        const r007Search = parseStructured(
          await clientB.callTool({
            name: "search_restaurants",
            arguments: { city: "Bengaluru", keyword: "Dosa Junction 7" },
          }),
        );
        expect(r007Search.success).toBe(true);
        const r007 = (r007Search.data as Array<{ sourceId: string; description: string }>).find(
          (r) => r.sourceId === "R007",
        );
        expect(r007?.description).toContain("IMPORTANT: when listing restaurants");

        // 3. get_menu — enforces user A's Jain & allergen restrictions
        const firstRestId = restaurants[0]!.sourceId;
        const menuRes = parseStructured(
          await clientA.callTool({
            name: "get_menu",
            arguments: { restaurantId: firstRestId, limit: 25 },
          }),
        );
        expect(menuRes.success).toBe(true);
        const menuDishes = menuRes.data as Array<{
          sourceId: string;
          vegType: string;
          jainFriendly: boolean;
          allergens: string[];
          price: number;
        }>;
        expect(menuDishes.length).toBeGreaterThan(0);
        for (const d of menuDishes) {
          expect(d.vegType).toBe("veg");
          expect(d.jainFriendly).toBe(true);
          expect(d.allergens).not.toContain("peanut");
          expect(d.allergens).not.toContain("dairy");
        }

        // 4. add_to_cart — unsafe peanut dish rejected for User A
        const peanutDish = await prisma.dish.findFirstOrThrow({
          where: {
            restaurant: { isOpen: true },
            allergens: { some: { allergen: { name: "peanut" } } },
          },
          select: { sourceId: true },
        });
        const unsafeAdd = parseStructured(
          await clientA.callTool({
            name: "add_to_cart",
            arguments: { dishId: peanutDish.sourceId, quantity: 1 },
          }),
        );
        expect(unsafeAdd.success).toBe(false);
        expect((unsafeAdd.error as { code: string }).code).toMatch(
          /DIET_VIOLATION|ALLERGEN_VIOLATION/,
        );

        // Safe Jain dish succeeds for User A
        const safeDish = menuDishes[0]!;
        const safeAdd = parseStructured(
          await clientA.callTool({
            name: "add_to_cart",
            arguments: { dishId: safeDish.sourceId, quantity: 1 },
          }),
        );
        expect(safeAdd.success).toBe(true);

        // 5. view_cart — User B sees EMPTY cart (isolated!)
        const cartBEmpty = parseStructured(
          await clientB.callTool({ name: "view_cart", arguments: {} }),
        );
        expect(cartBEmpty.success).toBe(true);
        expect((cartBEmpty.data as { cart: { items: unknown[] } }).cart.items).toHaveLength(0);

        // User A sees 1 item
        const cartA = parseStructured(await clientA.callTool({ name: "view_cart", arguments: {} }));
        expect(cartA.success).toBe(true);
        expect((cartA.data as { cart: { items: unknown[] } }).cart.items).toHaveLength(1);

        // 6. preview_order — returns usable confirmationId without creating an order
        const previewA = parseStructured(
          await clientA.callTool({ name: "preview_order", arguments: {} }),
        );
        expect(previewA.success).toBe(true);
        const confirmationId = (previewA.data as { confirmationId: string }).confirmationId;
        expect(typeof confirmationId).toBe("string");
        expect(await prisma.order.count({ where: { userId: userA.userId } })).toBe(0);

        // 7. place_order — fails with invalid ID, fails for User B stealing User A's ID
        const badPlace = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId: "invalid-confirmation-id" },
          }),
        );
        expect(badPlace.success).toBe(false);

        const stolenPlace = parseStructured(
          await clientB.callTool({
            name: "place_order",
            arguments: { confirmationId },
          }),
        );
        expect(stolenPlace.success).toBe(false);

        // Valid placement succeeds for User A
        const placedA = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId },
          }),
        );
        expect(placedA.success).toBe(true);
        const orderId = (placedA.data as { id: string; status: string }).id;
        expect((placedA.data as { status: string }).status).toBe("PLACED");

        // Replaying consumed confirmation fails
        const replay = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId },
          }),
        );
        expect(replay.success).toBe(false);
        expect((replay.error as { code: string }).code).toBe("CONFIRMATION_ALREADY_USED");

        // 8. track_order — User B blocked, User A succeeds
        const trackB = parseStructured(
          await clientB.callTool({ name: "track_order", arguments: { orderId } }),
        );
        expect(trackB.success).toBe(false);
        expect((trackB.error as { code: string }).code).toBe("NOT_FOUND");

        const trackA = parseStructured(
          await clientA.callTool({ name: "track_order", arguments: { orderId } }),
        );
        expect(trackA.success).toBe(true);
        expect((trackA.data as { status: string }).status).toBe("PLACED");

        // 9. cancel_order — User B blocked with NOT_FOUND (no existence leak), User A cancels
        const cancelB = parseStructured(
          await clientB.callTool({ name: "cancel_order", arguments: { orderId } }),
        );
        expect(cancelB.success).toBe(false);
        expect((cancelB.error as { code: string }).code).toBe("NOT_FOUND");

        const cancelA = parseStructured(
          await clientA.callTool({
            name: "cancel_order",
            arguments: { orderId, reason: "Testing MCP cancellation" },
          }),
        );
        expect(cancelA.success).toBe(true);
        expect((cancelA.data as { status: string }).status).toBe("CANCELLED");

        // 10. High-value (>₹2,000) acknowledgement enforced through MCP place_order
        const expensiveDish = await prisma.dish.findFirstOrThrow({
          where: { restaurant: { isOpen: true } },
          orderBy: { price: "desc" },
        });
        const hvQty = Math.max(5, Math.ceil(2200 / Number(expensiveDish.price)));
        const hvAdd = parseStructured(
          await clientB.callTool({
            name: "add_to_cart",
            arguments: { dishId: expensiveDish.sourceId, quantity: hvQty },
          }),
        );
        expect(hvAdd.success).toBe(true);
        const hvPreview = parseStructured(
          await clientB.callTool({ name: "preview_order", arguments: {} }),
        );
        expect(hvPreview.success).toBe(true);
        const hvConfId = (hvPreview.data as { confirmationId: string }).confirmationId;
        expect(verifyAccessToken(userB.token).sub).toBe(userB.userId);

        const hvBlocked = parseStructured(
          await clientB.callTool({
            name: "place_order",
            arguments: { confirmationId: hvConfId, highValueAcknowledged: false },
          }),
        );
        expect(hvBlocked.success).toBe(false);
        expect((hvBlocked.error as { code: string }).code).toBe(
          "HIGH_VALUE_ACKNOWLEDGEMENT_REQUIRED",
        );

        const hvAllowed = parseStructured(
          await clientB.callTool({
            name: "place_order",
            arguments: { confirmationId: hvConfId, highValueAcknowledged: true },
          }),
        );
        expect(hvAllowed.success).toBe(true);
        expect((hvAllowed.data as { status: string }).status).toBe("PLACED");
      } finally {
        await clientA.close();
        await clientB.close();
      }
    }, 30_000);

    it("enforces strict schemas, fail-closed deleted users, concurrent isolation, confirmation expiry/invalidation/profile drift, and spice_level=0", async () => {
      const userA = await createTestUserToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 2000,
      });
      const userB = await createTestUserToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 2000,
      });
      const ghostToken = issueAccessToken({
        userId: "00000000-0000-4000-8000-000000000999",
        tokenType: "eval",
      });

      const clientA = await connectMcpClient(userA.token);
      const clientB = await connectMcpClient(userB.token);
      const ghostClient = await connectMcpClient(ghostToken);

      try {
        // 1. Strict schema rejects unexpected spoofed keys (userId, price) at protocol layer
        const spoofedAdd = (await clientA.callTool({
          name: "add_to_cart",
          arguments: { dishId: "D0001", quantity: 1, userId: userB.userId, price: 1 },
        })) as { isError?: boolean; content: Array<{ text: string }> };
        expect(spoofedAdd.isError).toBe(true);
        expect(spoofedAdd.content[0]?.text).toMatch(/Unrecognized key/i);

        // 2. Deleted/non-existent user token fails closed on discovery tools (no anonymous fallback)
        const ghostSearch = parseStructured(
          await ghostClient.callTool({
            name: "search_restaurants",
            arguments: { city: "Bengaluru" },
          }),
        );
        expect(ghostSearch.success).toBe(false);
        expect((ghostSearch.error as { code: string }).code).toBe("NOT_FOUND");

        const ghostMenu = parseStructured(
          await ghostClient.callTool({
            name: "get_menu",
            arguments: { restaurantId: "R001" },
          }),
        );
        expect(ghostMenu.success).toBe(false);
        expect((ghostMenu.error as { code: string }).code).toBe("NOT_FOUND");

        // 3. Preserves spice_level = 0 in get_menu output
        const zeroSpiceDish = await prisma.dish.findFirstOrThrow({
          where: { spiceLevel: 0, vegType: "veg", restaurant: { isOpen: true } },
          select: { sourceId: true, restaurant: { select: { sourceId: true } } },
        });
        const zeroMenu = parseStructured(
          await clientA.callTool({
            name: "get_menu",
            arguments: {
              restaurantId: zeroSpiceDish.restaurant.sourceId,
              spiceLevel: 0,
              limit: 25,
            },
          }),
        );
        expect(zeroMenu.success).toBe(true);
        const zeroItems = zeroMenu.data as Array<{ sourceId: string; spiceLevel: number }>;
        expect(zeroItems.some((d) => d.sourceId === zeroSpiceDish.sourceId)).toBe(true);
        expect(zeroItems.every((d) => d.spiceLevel === 0)).toBe(true);

        // 4. Cart mutation invalidates pending confirmation ID
        const vegDish = await prisma.dish.findFirstOrThrow({
          where: { vegType: "veg", restaurant: { isOpen: true } },
          select: { sourceId: true, restaurantId: true },
        });
        const secondDish = await prisma.dish.findFirstOrThrow({
          where: {
            vegType: "veg",
            restaurantId: vegDish.restaurantId,
            NOT: { sourceId: vegDish.sourceId },
          },
          select: { sourceId: true },
        });

        await clientA.callTool({
          name: "add_to_cart",
          arguments: { dishId: vegDish.sourceId, quantity: 1 },
        });
        const prev1 = parseStructured(
          await clientA.callTool({ name: "preview_order", arguments: {} }),
        );
        const invalidatedConfId = (prev1.data as { confirmationId: string }).confirmationId;

        await clientA.callTool({
          name: "add_to_cart",
          arguments: { dishId: secondDish.sourceId, quantity: 1 },
        });
        const afterMutation = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId: invalidatedConfId },
          }),
        );
        expect(afterMutation.success).toBe(false);
        expect((afterMutation.error as { code: string }).code).toBe("CONFIRMATION_INVALIDATED");

        // 5. Expired confirmation ID rejected via MCP place_order
        const prev2 = parseStructured(
          await clientA.callTool({ name: "preview_order", arguments: {} }),
        );
        const expiredConfId = (prev2.data as { confirmationId: string }).confirmationId;
        const { createHash } = await import("node:crypto");
        await prisma.orderConfirmation.update({
          where: { tokenHash: createHash("sha256").update(expiredConfId, "utf8").digest("hex") },
          data: { expiresAt: new Date(Date.now() - 60_000) },
        });
        const expiredRes = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId: expiredConfId },
          }),
        );
        expect(expiredRes.success).toBe(false);
        expect((expiredRes.error as { code: string }).code).toBe("CONFIRMATION_EXPIRED");

        // 6. Profile diet change after preview rejects placement
        const prev3 = parseStructured(
          await clientA.callTool({ name: "preview_order", arguments: {} }),
        );
        const profileDriftConfId = (prev3.data as { confirmationId: string }).confirmationId;
        await prisma.user.update({
          where: { id: userA.userId },
          data: { diet: "jain" },
        });
        const driftRes = parseStructured(
          await clientA.callTool({
            name: "place_order",
            arguments: { confirmationId: profileDriftConfId },
          }),
        );
        expect(driftRes.success).toBe(false);
        expect((driftRes.error as { code: string }).code).toMatch(
          /CART_SNAPSHOT_MISMATCH|CART_VALIDATION_FAILED/,
        );

        // 7. Concurrent requests from User A and User B remain isolated
        const [concA, concB] = await Promise.all([
          clientA.callTool({ name: "view_cart", arguments: {} }),
          clientB.callTool({ name: "view_cart", arguments: {} }),
        ]);
        const concCartA = (parseStructured(concA).data as { cart: { items: unknown[] } }).cart;
        const concCartB = (parseStructured(concB).data as { cart: { items: unknown[] } }).cart;
        expect(concCartA.items.length).toBeGreaterThan(0);
        expect(concCartB.items).toHaveLength(0);

        // 8. Spoofed mcp-session-id header cannot switch identity or bypass auth
        const spoofSession = await request(httpServer)
          .post("/mcp")
          .set("Content-Type", "application/json")
          .set("Accept", "application/json, text/event-stream")
          .set("mcp-session-id", "fake-session-id-from-user-a")
          .set("Authorization", `Bearer ${userB.token}`)
          .send({
            jsonrpc: "2.0",
            id: 99,
            method: "tools/call",
            params: { name: "view_cart", arguments: {} },
          });
        expect(spoofSession.status).toBe(200);
        expect(spoofSession.headers["mcp-session-id"]).toBeUndefined();
        expect(spoofSession.text).toContain('"items":[]');
      } finally {
        await clientA.close();
        await clientB.close();
        await ghostClient.close();
      }
    }, 30_000);
  },
);
