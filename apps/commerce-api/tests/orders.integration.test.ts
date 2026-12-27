import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import request from "supertest";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { disconnectDatabase } from "../src/config/database.js";
import { seedCatalog } from "../src/dataset/seed.js";
import { verifyAccessToken } from "../src/modules/auth/token.service.js";
import { hashConfirmationToken } from "../src/modules/orders/order.rules.js";
import { OrderLifecycleService } from "../src/modules/orders/order-lifecycle.service.js";
import { OrderSimulatorService } from "../src/modules/orders/order-simulator.service.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
const isProductionEnv = process.env.NODE_ENV === "production";
const isRunnable = Boolean(
  !isProductionEnv &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder"),
);

if (isRunnable && testDbUrl) {
  process.env.DATABASE_URL = testDbUrl;
}

describe.skipIf(!isRunnable)(
  "Phase 6: Orders, Confirmation Security & Simulator (live PostgreSQL)",
  () => {
    const prisma = new PrismaClient({
      datasources: testDbUrl ? { db: { url: testDbUrl } } : undefined,
    });
    const app = createApp();
    const lifecycle = new OrderLifecycleService(prisma);
    const createdUserIds: string[] = [];

    async function createEvalToken(payload: {
      diet: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens: string[];
      city: string;
      budget: number;
    }): Promise<string> {
      const res = await request(app).post("/api/eval/token").send(payload);
      expect(res.status).toBe(201);
      const token = res.body.token as string;
      createdUserIds.push(verifyAccessToken(token).sub);
      return token;
    }

    async function findOpenRestaurantDishes() {
      const rest = await prisma.restaurant.findFirstOrThrow({
        where: { isOpen: true, city: "Bengaluru" },
        include: {
          dishes: {
            where: { vegType: "veg", allergens: { none: {} } },
            orderBy: { sourceId: "asc" },
            take: 2,
          },
        },
        orderBy: { sourceId: "asc" },
      });
      if (rest.dishes.length < 2) {
        throw new Error("Expected at least 2 safe veg dishes for test restaurant");
      }
      return { rest, dish1: rest.dishes[0]!, dish2: rest.dishes[1]! };
    }

    beforeAll(async () => {
      await prisma.$connect();
      const [rCount, dCount] = await Promise.all([prisma.restaurant.count(), prisma.dish.count()]);
      if (rCount < 120 || dCount < 3000) {
        await seedCatalog(prisma);
      }
    }, 60_000);

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        await prisma.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.orderConfirmation.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDatabase();
      await prisma.$disconnect();
    });

    it("handles preview security, hash-only storage, expiry, and snapshot invalidation on cart/price/diet changes", async () => {
      // Unauthenticated preview rejected
      expect((await request(app).post("/api/orders/preview")).status).toBe(401);

      const token = await createEvalToken({
        diet: "veg",
        allergens: [],
        city: "Bengaluru",
        budget: 1000,
      });
      const userId = verifyAccessToken(token).sub;

      // Empty cart rejected
      expect(
        (await request(app).post("/api/orders/preview").set("Authorization", `Bearer ${token}`))
          .status,
      ).toBe(422);

      const { dish1, dish2 } = await findOpenRestaurantDishes();
      const addRes = await request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ dishId: dish1.sourceId, quantity: 1 });
      expect(addRes.status).toBe(200);
      const item1Id = addRes.body.data.items[0].id as string;

      // Valid preview stores ONLY SHA-256 hash, never creates order, never mutates cart
      const preview1 = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      expect(preview1.status).toBe(201);
      const conf1 = preview1.body.data.confirmationId as string;
      expect(preview1.body.data.orderPreview.total).toBe(Number(dish1.price));
      expect(preview1.body.data.orderPreview.currency).toBe("INR");

      const dbConf = await prisma.orderConfirmation.findUnique({
        where: { tokenHash: hashConfirmationToken(conf1) },
      });
      expect(dbConf).not.toBeNull();
      expect(dbConf?.tokenHash).not.toBe(conf1);
      expect(await prisma.order.count({ where: { userId } })).toBe(0);

      // Random & missing confirmation rejected
      expect(
        (
          await request(app)
            .post("/api/orders/place")
            .set("Authorization", `Bearer ${token}`)
            .send({})
        ).status,
      ).toBe(400);
      expect(
        (
          await request(app)
            .post("/api/orders/place")
            .set("Authorization", `Bearer ${token}`)
            .send({ confirmationId: "not-a-real-confirmation-id" })
        ).status,
      ).toBe(422);

      // Quantity change invalidates old confirmation
      await request(app)
        .patch(`/api/cart/items/${item1Id}`)
        .set("Authorization", `Bearer ${token}`)
        .send({ quantity: 2 });
      const staleQty = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: conf1 });
      expect(staleQty.status).toBe(409);

      // Add/remove item invalidates confirmation
      const preview2 = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      const conf2 = preview2.body.data.confirmationId as string;
      await request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ dishId: dish2.sourceId, quantity: 1 });
      expect(
        (
          await request(app)
            .post("/api/orders/place")
            .set("Authorization", `Bearer ${token}`)
            .send({ confirmationId: conf2 })
        ).status,
      ).toBe(409);

      // Expired confirmation rejected
      const previewExp = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      const confExp = previewExp.body.data.confirmationId as string;
      await prisma.orderConfirmation.update({
        where: { tokenHash: hashConfirmationToken(confExp) },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });
      const expRes = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: confExp });
      expect(expRes.status).toBe(422);
      expect(expRes.body.error.code).toBe("CONFIRMATION_EXPIRED");

      // Dish price change invalidates confirmation via canonical snapshot hash
      const previewPrice = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      const confPrice = previewPrice.body.data.confirmationId as string;
      const origPrice = dish1.price;
      try {
        await prisma.dish.update({
          where: { id: dish1.id },
          data: { price: origPrice.add(new Prisma.Decimal("10.00")) },
        });
        const priceRes = await request(app)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${token}`)
          .send({ confirmationId: confPrice });
        expect(priceRes.status).toBe(409);
        expect(priceRes.body.error.code).toBe("CART_SNAPSHOT_MISMATCH");
      } finally {
        await prisma.dish.update({ where: { id: dish1.id }, data: { price: origPrice } });
      }

      // Diet change invalidates confirmation
      const previewDiet = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${token}`);
      const confDiet = previewDiet.body.data.confirmationId as string;
      await prisma.user.update({ where: { id: userId }, data: { diet: "nonveg" } });
      const dietRes = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${token}`)
        .send({ confirmationId: confDiet });
      expect(dietRes.status).toBe(409);

      expect(await prisma.order.count({ where: { userId } })).toBe(0);
    }, 30_000);

    it("enforces high-value (>₹2,000) acknowledgement, atomic placement, replay prevention, cross-user isolation, and concurrent double-place race", async () => {
      const tokenA = await createEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 5000,
      });
      const tokenB = await createEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 5000,
      });
      const userAId = verifyAccessToken(tokenA).sub;
      const { dish1 } = await findOpenRestaurantDishes();

      // Push subtotal > ₹2,000
      const qty = Math.max(10, Math.ceil(2100 / Number(dish1.price)));
      await request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ dishId: dish1.sourceId, quantity: qty });

      const preview = await request(app)
        .post("/api/orders/preview")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(preview.status).toBe(201);
      expect(preview.body.data.orderPreview.requiresAdditionalConfirmation).toBe(true);
      const confId = preview.body.data.confirmationId as string;

      // User B cannot consume User A's confirmation
      const stolen = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${tokenB}`)
        .send({ confirmationId: confId, highValueAcknowledged: true });
      expect(stolen.status).toBe(422);

      // Without highValueAcknowledged -> rejected
      const unack = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ confirmationId: confId, highValueAcknowledged: false });
      expect(unack.status).toBe(422);
      expect(unack.body.error.code).toBe("HIGH_VALUE_ACKNOWLEDGEMENT_REQUIRED");

      // Genuine concurrent double-place with the SAME confirmation ID -> strictly 1 succeeds, 1 conflicts
      const [r1, r2] = await Promise.all([
        request(app)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ confirmationId: confId, highValueAcknowledged: true }),
        request(app)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ confirmationId: confId, highValueAcknowledged: true }),
      ]);

      const successes = [r1, r2].filter((r) => r.status === 201);
      const conflicts = [r1, r2].filter((r) => r.status === 409);
      expect(successes).toHaveLength(1);
      expect(conflicts).toHaveLength(1);

      const order = successes[0]!.body.data;
      expect(order.status).toBe("PLACED");
      expect(order.items).toHaveLength(1);
      expect(order.items[0].dishNameSnapshot).toBe(dish1.name);
      expect(order.items[0].unitPrice).toBe(Number(dish1.price));
      expect(await prisma.order.count({ where: { userId: userAId } })).toBe(1);

      // Cart was cleared atomically
      const cartAfter = await request(app)
        .get("/api/cart")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(cartAfter.body.data.items).toHaveLength(0);

      // Replay with consumed confirmation ID rejected
      const replay = await request(app)
        .post("/api/orders/place")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ confirmationId: confId, highValueAcknowledged: true });
      expect(replay.status).toBe(409);
      expect(replay.body.error.code).toBe("CONFIRMATION_ALREADY_USED");

      // User B cannot view, track, or cancel User A's order
      expect(
        (await request(app).get(`/api/orders/${order.id}`).set("Authorization", `Bearer ${tokenB}`))
          .status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .get(`/api/orders/${order.id}/track`)
            .set("Authorization", `Bearer ${tokenB}`)
        ).status,
      ).toBe(404);
      expect(
        (
          await request(app)
            .post(`/api/orders/${order.id}/cancel`)
            .set("Authorization", `Bearer ${tokenB}`)
            .send({})
        ).status,
      ).toBe(404);

      // User A can list history and track order
      const listA = await request(app).get("/api/orders").set("Authorization", `Bearer ${tokenA}`);
      expect(listA.status).toBe(200);
      expect(listA.body.pagination.total).toBe(1);

      const trackA = await request(app)
        .get(`/api/orders/${order.id}/track`)
        .set("Authorization", `Bearer ${tokenA}`);
      expect(trackA.status).toBe(200);
      expect(trackA.body.data.history).toHaveLength(1);
      expect(trackA.body.data.history[0].toStatus).toBe("PLACED");
    }, 30_000);

    it("progresses full lifecycle via restart-safe simulator, enforces cancellation/rejection rules, and handles concurrent workers", async () => {
      const token = await createEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 2000,
      });
      const { dish1 } = await findOpenRestaurantDishes();

      async function placeSmallOrder() {
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dish1.sourceId, quantity: 1 });
        const prev = await request(app)
          .post("/api/orders/preview")
          .set("Authorization", `Bearer ${token}`);
        const placed = await request(app)
          .post("/api/orders/place")
          .set("Authorization", `Bearer ${token}`)
          .send({ confirmationId: prev.body.data.confirmationId });
        expect(placed.status).toBe(201);
        return placed.body.data.id as string;
      }

      // Order 1: newly placed order stays PLACED before its transition timestamp is due
      const order1Id = await placeSmallOrder();
      const simA = new OrderSimulatorService(prisma, { stepDelayMs: 5_000 });
      const simB = new OrderSimulatorService(prisma, { stepDelayMs: 5_000 });

      const order1Placed = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
      expect(order1Placed.status).toBe("PLACED");
      await simA.tickDueOrders(new Date(order1Placed.placedAt.getTime() + 1_000));
      expect((await prisma.order.findUniqueOrThrow({ where: { id: order1Id } })).status).toBe(
        "PLACED",
      );

      // Restaurant accepts PLACED order explicitly -> enters persistent simulator progression
      await lifecycle.acceptOrder(order1Id, 5_000);
      const order1Accepted = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
      expect(order1Accepted.status).toBe("ACCEPTED");
      expect(order1Accepted.nextTransitionAt).not.toBeNull();

      // Advance ACCEPTED -> PREPARING with two concurrent workers using deterministic injected clock (no duplicate history!)
      const preparingDue = new Date(order1Accepted.nextTransitionAt!.getTime() + 1);
      await Promise.all([simA.tickDueOrders(preparingDue), simB.tickDueOrders(preparingDue)]);
      const order1Preparing = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
      expect(order1Preparing.status).toBe("PREPARING");
      expect(
        await prisma.orderStatusHistory.count({
          where: { orderId: order1Id, toStatus: "PREPARING" },
        }),
      ).toBe(1);

      // Cancellation disallowed once PREPARING
      expect(
        (
          await request(app)
            .post(`/api/orders/${order1Id}/cancel`)
            .set("Authorization", `Bearer ${token}`)
            .send({ reason: "Changed mind" })
        ).status,
      ).toBe(422);

      // Restart-safe progression: fresh simulator instances resume PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
      const outForDeliveryDue = new Date(order1Preparing.nextTransitionAt!.getTime() + 1);
      await new OrderSimulatorService(prisma, { stepDelayMs: 5_000 }).tickDueOrders(
        outForDeliveryDue,
      );
      const order1Out = await prisma.order.findUniqueOrThrow({ where: { id: order1Id } });
      expect(order1Out.status).toBe("OUT_FOR_DELIVERY");

      const deliveredDue = new Date(order1Out.nextTransitionAt!.getTime() + 1);
      await new OrderSimulatorService(prisma, { stepDelayMs: 5_000 }).tickDueOrders(deliveredDue);

      const finalTrack = await request(app)
        .get(`/api/orders/${order1Id}/track`)
        .set("Authorization", `Bearer ${token}`);
      expect(finalTrack.body.data.status).toBe("DELIVERED");
      expect(finalTrack.body.data.history.map((h: { toStatus: string }) => h.toStatus)).toEqual([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]);

      // Delivered order stays terminal even when ticked again far in the future
      await simA.tickDueOrders(new Date(deliveredDue.getTime() + 60_000));
      expect((await prisma.order.findUniqueOrThrow({ where: { id: order1Id } })).status).toBe(
        "DELIVERED",
      );
      expect(await prisma.orderStatusHistory.count({ where: { orderId: order1Id } })).toBe(5);

      // Order 2: PLACED -> REJECTED (stays terminal, simulator does not advance)
      const order2Id = await placeSmallOrder();
      await lifecycle.rejectOrder(order2Id, "Kitchen out of stock");
      await prisma.order.update({
        where: { id: order2Id },
        data: { nextTransitionAt: new Date(Date.now() - 1000) },
      });
      await simA.tickDueOrders(new Date(Date.now() + 60_000));
      const order2 = await prisma.order.findUniqueOrThrow({ where: { id: order2Id } });
      expect(order2.status).toBe("REJECTED");
      expect(order2.rejectionReason).toBe("Kitchen out of stock");
      await expect(lifecycle.acceptOrder(order2Id)).rejects.toThrow(/REJECTED/i);
      await expect(
        lifecycle.transitionOrder({ orderId: order2Id, toStatus: "ACCEPTED", actor: "restaurant" }),
      ).rejects.toThrow(/terminal/i);

      // Order 3: PLACED -> CANCELLED (stays terminal, simulator does not advance)
      const order3Id = await placeSmallOrder();
      const cancelRes = await request(app)
        .post(`/api/orders/${order3Id}/cancel`)
        .set("Authorization", `Bearer ${token}`)
        .send({ reason: "Ordered wrong item" });
      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.data.status).toBe("CANCELLED");
      expect(cancelRes.body.data.cancellationReason).toBe("Ordered wrong item");

      await prisma.order.update({
        where: { id: order3Id },
        data: { nextTransitionAt: new Date(Date.now() - 1000) },
      });
      await simA.tickDueOrders(new Date(Date.now() + 60_000));
      const order3 = await prisma.order.findUniqueOrThrow({ where: { id: order3Id } });
      expect(order3.status).toBe("CANCELLED");
      expect(await prisma.orderStatusHistory.count({ where: { orderId: order3Id } })).toBe(2);
    }, 30_000);
  },
);
