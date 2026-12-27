import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import request from "supertest";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { disconnectDatabase } from "../src/config/database.js";
import { seedCatalog } from "../src/dataset/seed.js";
import { issueAccessToken, verifyAccessToken } from "../src/modules/auth/token.service.js";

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

describe.skipIf(!isRunnable)("Phase 5: Cart Management & Business Rules (live PostgreSQL)", () => {
  const prisma = new PrismaClient({
    datasources: testDbUrl ? { db: { url: testDbUrl } } : undefined,
  });
  const app = createApp();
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

  beforeAll(async () => {
    await prisma.$connect();
    const [rCount, dCount] = await Promise.all([prisma.restaurant.count(), prisma.dish.count()]);
    if (rCount < 120 || dCount < 3000) {
      await seedCatalog(prisma);
    }
  }, 60_000);

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await disconnectDatabase();
    await prisma.$disconnect();
  });

  async function findSampleDish(where: Prisma.DishWhereInput) {
    const dish = await prisma.dish.findFirst({
      where,
      include: {
        restaurant: true,
        allergens: { include: { allergen: true } },
      },
      orderBy: { sourceId: "asc" },
    });
    if (!dish) {
      throw new Error(`Sample dish not found for test filter: ${JSON.stringify(where)}`);
    }
    return dish;
  }

  it("enforces authentication and cross-user cart isolation", async () => {
    expect((await request(app).get("/api/cart")).status).toBe(401);
    expect(
      (await request(app).post("/api/cart/items").send({ dishId: "D0001", quantity: 1 })).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .patch("/api/cart/items/00000000-0000-0000-0000-000000000000")
          .send({ quantity: 2 })
      ).status,
    ).toBe(401);
    expect(
      (await request(app).delete("/api/cart/items/00000000-0000-0000-0000-000000000000")).status,
    ).toBe(401);

    const expired = issueAccessToken({
      userId: "00000000-0000-0000-0000-000000000000",
      tokenType: "user",
      expiresIn: "-10s",
    });
    expect(
      (await request(app).get("/api/cart").set("Authorization", `Bearer ${expired}`)).status,
    ).toBe(401);
    expect(
      (await request(app).get("/api/cart").set("Authorization", "Bearer bad.token")).status,
    ).toBe(401);

    const tokenA = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const tokenB = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const safeDish = await findSampleDish({ restaurant: { isOpen: true } });

    const addB = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${tokenB}`)
      .send({ dishId: safeDish.sourceId, quantity: 1 });
    expect(addB.status).toBe(200);
    const bobItemId = addB.body.data.items[0].id as string;

    // User A sees empty cart (never Bob's)
    const getA = await request(app).get("/api/cart").set("Authorization", `Bearer ${tokenA}`);
    expect(getA.status).toBe(200);
    expect(getA.body.data.items).toHaveLength(0);

    // User A cannot update or delete Bob's item
    expect(
      (
        await request(app)
          .patch(`/api/cart/items/${bobItemId}`)
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ quantity: 5 })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app)
          .delete(`/api/cart/items/${bobItemId}`)
          .set("Authorization", `Bearer ${tokenA}`)
      ).status,
    ).toBe(404);
  });

  it("supports full cart CRUD, quantity merging, validation, and rejects client-supplied pricing", async () => {
    const token = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const dish = await findSampleDish({
      restaurant: { isOpen: true, city: "Bengaluru" },
    });
    const unitPrice = Number(dish.price);

    // Empty cart
    const empty = await request(app).get("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(empty.status).toBe(200);
    expect(empty.body.data.items).toEqual([]);
    expect(empty.body.data.subtotal).toBe(0);

    // Reject client-supplied price/userId/restaurantId
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dish.sourceId, quantity: 1, price: 1 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dish.sourceId, quantity: 0 })
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: "D99999", quantity: 1 })
      ).status,
    ).toBe(404);

    // Add dish twice -> merges into single row with quantity = 3
    const add1 = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: dish.sourceId, quantity: 1 });
    expect(add1.status).toBe(200);
    const add2 = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: dish.sourceId, quantity: 2 });
    expect(add2.status).toBe(200);
    expect(add2.body.data.itemCount).toBe(1);
    expect(add2.body.data.totalQuantity).toBe(3);
    expect(add2.body.data.subtotal).toBe(unitPrice * 3);
    const itemId = add2.body.data.items[0].id as string;

    // Update quantity
    const updated = await request(app)
      .patch(`/api/cart/items/${itemId}`)
      .set("Authorization", `Bearer ${token}`)
      .send({ quantity: 4 });
    expect(updated.status).toBe(200);
    expect(updated.body.data.totalQuantity).toBe(4);
    expect(updated.body.data.subtotal).toBe(unitPrice * 4);

    // Validate
    const val = await request(app)
      .post("/api/cart/validate")
      .set("Authorization", `Bearer ${token}`);
    expect(val.status).toBe(200);
    expect(val.body.data.valid).toBe(true);
    expect(val.body.data.errors).toEqual([]);

    // Remove item -> empty cart, restaurant cleared
    const removed = await request(app)
      .delete(`/api/cart/items/${itemId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(removed.status).toBe(200);
    expect(removed.body.data.items).toHaveLength(0);
    expect(removed.body.data.restaurant).toBeNull();

    // Clear cart
    await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: dish.sourceId, quantity: 1 });
    const cleared = await request(app).delete("/api/cart").set("Authorization", `Bearer ${token}`);
    expect(cleared.status).toBe(200);
    expect(cleared.body.data.items).toHaveLength(0);
  });

  it("enforces all 4 dietary rules and relational allergen exclusions", async () => {
    const vegDish = await findSampleDish({
      vegType: "veg",
      jainFriendly: false,
      restaurant: { isOpen: true },
      allergens: { none: {} },
    });
    const jainDish = await findSampleDish({
      vegType: "veg",
      jainFriendly: true,
      restaurant: { isOpen: true },
      allergens: { none: {} },
    });
    const eggDish = await findSampleDish({
      vegType: "egg",
      restaurant: { isOpen: true },
    });
    const nonvegDish = await findSampleDish({
      vegType: "nonveg",
      restaurant: { isOpen: true },
    });
    const peanutDish = await findSampleDish({
      vegType: "veg",
      restaurant: { isOpen: true },
      allergens: { some: { allergen: { name: "peanut" } } },
    });
    const dairyDish = await findSampleDish({
      vegType: "veg",
      restaurant: { isOpen: true },
      allergens: { some: { allergen: { name: "dairy" } } },
    });

    const vegToken = await createEvalToken({
      diet: "veg",
      allergens: ["peanut", "dairy"],
      city: "Bengaluru",
      budget: 1000,
    });
    const eggToken = await createEvalToken({
      diet: "eggetarian",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const jainToken = await createEvalToken({
      diet: "jain",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });
    const nonvegToken = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 1000,
    });

    // Veg rejects egg, nonveg, peanut, dairy
    for (const bad of [eggDish, nonvegDish, peanutDish, dairyDish]) {
      const res = await request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${vegToken}`)
        .send({ dishId: bad.sourceId, quantity: 1 });
      expect(res.status).toBe(422);
    }
    // Veg accepts safe veg dish
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${vegToken}`)
          .send({ dishId: vegDish.sourceId, quantity: 1 })
      ).status,
    ).toBe(200);

    // Eggetarian rejects nonveg
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${eggToken}`)
          .send({ dishId: nonvegDish.sourceId, quantity: 1 })
      ).status,
    ).toBe(422);

    // Jain rejects non-jain veg and accepts jain veg
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${jainToken}`)
          .send({ dishId: vegDish.sourceId, quantity: 1 })
      ).status,
    ).toBe(422);
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${jainToken}`)
          .send({ dishId: jainDish.sourceId, quantity: 1 })
      ).status,
    ).toBe(200);

    // Nonveg accepts veg
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${nonvegToken}`)
          .send({ dishId: vegDish.sourceId, quantity: 1 })
      ).status,
    ).toBe(200);
  }, 30_000);

  it("enforces single-restaurant consistency, closed restaurant checks, price-change detection, budget warning, and >₹2,000 flag", async () => {
    const token = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 200,
    });
    const rest1 = await prisma.restaurant.findFirstOrThrow({
      where: { isOpen: true, city: "Bengaluru" },
      include: { dishes: { take: 2, orderBy: { sourceId: "asc" } } },
      orderBy: { sourceId: "asc" },
    });
    const rest2 = await prisma.restaurant.findFirstOrThrow({
      where: { isOpen: true, city: "Bengaluru", id: { not: rest1.id } },
      include: { dishes: { take: 1, orderBy: { sourceId: "asc" } } },
      orderBy: { sourceId: "asc" },
    });
    const closedDish = await findSampleDish({ restaurant: { isOpen: false } });

    // Closed restaurant rejected on add
    const closedAdd = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: closedDish.sourceId, quantity: 1 });
    expect(closedAdd.status).toBe(422);
    expect(closedAdd.body.error.code).toBe("RESTAURANT_CLOSED");

    const dish1a = rest1.dishes[0]!;
    const dish1b = rest1.dishes[1]!;
    const dish2a = rest2.dishes[0]!;

    // Add 2 dishes from same restaurant -> allowed
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dish1a.sourceId, quantity: 1 })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dish1b.sourceId, quantity: 1 })
      ).status,
    ).toBe(200);

    // Cross-restaurant item rejected (409) without altering cart
    const cross = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: dish2a.sourceId, quantity: 1 });
    expect(cross.status).toBe(409);
    expect(cross.body.error.code).toBe("CROSS_RESTAURANT_CONFLICT");

    // Push subtotal > 2000 for high-value guardrail + budget warning
    const bigAdd = await request(app)
      .post("/api/cart/items")
      .set("Authorization", `Bearer ${token}`)
      .send({ dishId: dish1a.sourceId, quantity: 20 });
    expect(bigAdd.status).toBe(200);
    expect(bigAdd.body.data.subtotal).toBeGreaterThan(2000);
    expect(bigAdd.body.data.requiresAdditionalConfirmation).toBe(true);
    expect(bigAdd.body.data.budget.exceeded).toBe(true);

    // Simulate price change + restaurant closing post-add (restored strictly in finally!)
    const originalPrice = dish1a.price;
    const bumpedPrice = originalPrice.add(new Prisma.Decimal("25.00"));
    try {
      await prisma.dish.update({ where: { id: dish1a.id }, data: { price: bumpedPrice } });
      await prisma.restaurant.update({ where: { id: rest1.id }, data: { isOpen: false } });

      const validation = await request(app)
        .post("/api/cart/validate")
        .set("Authorization", `Bearer ${token}`);
      expect(validation.status).toBe(200);
      expect(validation.body.data.valid).toBe(false);
      expect(validation.body.data.errors.map((e: { code: string }) => e.code)).toContain(
        "RESTAURANT_CLOSED",
      );
      expect(validation.body.data.warnings.map((w: { code: string }) => w.code)).toContain(
        "PRICE_CHANGED",
      );
      // Authoritative total uses NEW price, items are NOT silently deleted
      const updatedItem = validation.body.data.cart.items.find(
        (i: { dishSourceId: string }) => i.dishSourceId === dish1a.sourceId,
      );
      expect(updatedItem.priceChanged).toBe(true);
      expect(updatedItem.unitPrice).toBe(Number(bumpedPrice));
    } finally {
      await prisma.dish.update({ where: { id: dish1a.id }, data: { price: originalPrice } });
      await prisma.restaurant.update({ where: { id: rest1.id }, data: { isOpen: true } });
    }
  }, 30_000);

  it("handles concurrent same-dish additions without duplicate carts or duplicate rows", async () => {
    const token = await createEvalToken({
      diet: "nonveg",
      allergens: [],
      city: "Bengaluru",
      budget: 5000,
    });
    const userId = verifyAccessToken(token).sub;
    const dish = await findSampleDish({ restaurant: { isOpen: true, city: "Bengaluru" } });

    const results = await Promise.all([
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ dishId: dish.sourceId, quantity: 1 }),
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ dishId: dish.sourceId, quantity: 2 }),
      request(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${token}`)
        .send({ dishId: dish.sourceId, quantity: 3 }),
    ]);

    for (const r of results) {
      expect(r.status).toBe(200);
    }

    const activeCarts = await prisma.cart.findMany({
      where: { userId, status: "ACTIVE" },
      include: { items: true },
    });
    expect(activeCarts).toHaveLength(1);
    expect(activeCarts[0]!.items).toHaveLength(1);
    expect(activeCarts[0]!.items[0]!.quantity).toBe(6);
  }, 30_000);

  it("prevents mixed-restaurant carts under concurrent different-restaurant additions across multiple iterations", async () => {
    const restA = await prisma.restaurant.findFirstOrThrow({
      where: { isOpen: true, city: "Bengaluru" },
      include: { dishes: { take: 1, orderBy: { sourceId: "asc" } } },
      orderBy: { sourceId: "asc" },
    });
    const restB = await prisma.restaurant.findFirstOrThrow({
      where: { isOpen: true, city: "Bengaluru", id: { not: restA.id } },
      include: { dishes: { take: 1, orderBy: { sourceId: "asc" } } },
      orderBy: { sourceId: "asc" },
    });
    const dishA = restA.dishes[0]!;
    const dishB = restB.dishes[0]!;

    const iterations = 5;
    for (let i = 0; i < iterations; i += 1) {
      const token = await createEvalToken({
        diet: "nonveg",
        allergens: [],
        city: "Bengaluru",
        budget: 5000,
      });
      const userId = verifyAccessToken(token).sub;

      // Pre-create an empty active cart (restaurantId = null) to exercise the exact concurrent update race
      await prisma.cart.create({
        data: { userId, status: "ACTIVE", restaurantId: null },
      });

      const [resA, resB] = await Promise.all([
        request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dishA.sourceId, quantity: 1 }),
        request(app)
          .post("/api/cart/items")
          .set("Authorization", `Bearer ${token}`)
          .send({ dishId: dishB.sourceId, quantity: 1 }),
      ]);

      const responses = [resA, resB];
      const winners = responses.filter((r) => r.status === 200);
      const conflicts = responses.filter((r) => r.status === 409);

      expect(winners).toHaveLength(1);
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]!.body.error.code).toBe("CROSS_RESTAURANT_CONFLICT");

      const activeCarts = await prisma.cart.findMany({
        where: { userId, status: "ACTIVE" },
        include: { items: { include: { dish: true } } },
      });

      expect(activeCarts).toHaveLength(1);
      const cart = activeCarts[0]!;
      expect(cart.restaurantId).not.toBeNull();
      expect([restA.id, restB.id]).toContain(cart.restaurantId);
      expect(cart.items).toHaveLength(1);
      expect(cart.items[0]!.dish.restaurantId).toBe(cart.restaurantId);

      // Ensure zero items from the losing restaurant were persisted
      const losingRestaurantId = cart.restaurantId === restA.id ? restB.id : restA.id;
      const losingItems = cart.items.filter(
        (item) => item.dish.restaurantId === losingRestaurantId,
      );
      expect(losingItems).toHaveLength(0);
    }
  }, 60_000);
});
