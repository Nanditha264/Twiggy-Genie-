import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { Prisma, PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedCatalog } from "../src/dataset/seed.js";
import { verifyCatalogIntegrity } from "../src/dataset/verify.js";
import { CatalogRepository } from "../src/repositories/catalog.repository.js";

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

/**
 * Real PostgreSQL integration tests.
 * Strictly requires TEST_DATABASE_URL (never runs against production or without explicit test DB config).
 * Skips honestly when TEST_DATABASE_URL is not configured.
 * Never resets or truncates tables.
 */
describe.skipIf(!isRunnable)("PostgreSQL catalog integration", () => {
  const prisma = new PrismaClient({
    datasources: testDbUrl ? { db: { url: testDbUrl } } : undefined,
  });
  const repository = new CatalogRepository(prisma);
  const testRestaurantSourceId = "RTST_INT_01";
  const testDishSourceId = "DTST_INT_01";

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterAll(async () => {
    await prisma.dish.deleteMany({ where: { sourceId: testDishSourceId } });
    await prisma.restaurant.deleteMany({ where: { sourceId: testRestaurantSourceId } });
    await prisma.$disconnect();
  });

  it("enforces unique restaurant sourceId and foreign-key constraints", async () => {
    const restaurant = await prisma.restaurant.create({
      data: {
        sourceId: testRestaurantSourceId,
        name: "Integration Test Kitchen",
        city: "Bengaluru",
        cuisine: "South Indian",
        description: "Test restaurant created for Phase 2 integration test.",
        latitude: new Prisma.Decimal("12.971600"),
        longitude: new Prisma.Decimal("77.594600"),
        rating: new Prisma.Decimal("4.2"),
        openHours: "10:00-22:00",
        isOpen: true,
        priceBand: 2,
      },
    });

    await expect(
      prisma.restaurant.create({
        data: {
          sourceId: testRestaurantSourceId,
          name: "Duplicate Restaurant",
          city: "Bengaluru",
          cuisine: "South Indian",
          description: "Should fail due to unique source_id.",
          latitude: new Prisma.Decimal("12.971600"),
          longitude: new Prisma.Decimal("77.594600"),
          rating: new Prisma.Decimal("4.0"),
          openHours: "10:00-22:00",
          isOpen: true,
          priceBand: 2,
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.dish.create({
        data: {
          sourceId: "DTST_ORPHAN_01",
          restaurantId: "00000000-0000-0000-0000-000000000000",
          name: "Orphan Dish",
          vegType: "veg",
          jainFriendly: false,
          spiceLevel: 0,
          price: new Prisma.Decimal("100.00"),
          prepMinutes: 15,
          rating: new Prisma.Decimal("4.0"),
        },
      }),
    ).rejects.toThrow();

    const dish = await prisma.dish.create({
      data: {
        sourceId: testDishSourceId,
        restaurantId: restaurant.id,
        name: "Test Dosa",
        vegType: "veg",
        jainFriendly: true,
        spiceLevel: 0,
        price: new Prisma.Decimal("150.00"),
        prepMinutes: 12,
        rating: new Prisma.Decimal("4.4"),
      },
    });

    const loadedDish = await repository.findDishBySourceId(dish.sourceId);
    expect(loadedDish?.restaurantSourceId).toBe(testRestaurantSourceId);
    expect(loadedDish?.spiceLevel).toBe(0);
    expect(loadedDish?.price).toBe("150");
  });

  it("rolls back atomic transaction on failure", async () => {
    const rollbackSourceId = "RTST_ROLLBACK_01";
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.restaurant.create({
          data: {
            sourceId: rollbackSourceId,
            name: "Rollback Kitchen",
            city: "Pune",
            cuisine: "North Indian",
            description: "Should roll back.",
            latitude: new Prisma.Decimal("18.520400"),
            longitude: new Prisma.Decimal("73.856700"),
            rating: new Prisma.Decimal("4.0"),
            openHours: "10:00-22:00",
            isOpen: true,
            priceBand: 1,
          },
        });
        throw new Error("Intentional rollback trigger");
      }),
    ).rejects.toThrow("Intentional rollback trigger");

    const found = await prisma.restaurant.findUnique({ where: { sourceId: rollbackSourceId } });
    expect(found).toBeNull();
  });

  it("runs idempotent seed and passes integrity verification", async () => {
    const firstRun = await seedCatalog(prisma);
    const secondRun = await seedCatalog(prisma);

    expect(firstRun.restaurants.rejected).toBe(0);
    expect(firstRun.dishes.rejected).toBe(0);

    expect(secondRun.restaurants.inserted).toBe(0);
    expect(secondRun.restaurants.updated).toBe(120);
    expect(secondRun.dishes.inserted).toBe(0);
    expect(secondRun.dishes.updated).toBe(3000);

    const integrity = await verifyCatalogIntegrity(prisma);
    expect(integrity.restaurants.total).toBeGreaterThanOrEqual(120);
    expect(integrity.dishes.total).toBeGreaterThanOrEqual(3000);
    expect(integrity.relationships.orphanDishes).toBe(0);
    expect(integrity.relationships.duplicateRestaurantSourceIds).toBe(0);
    expect(integrity.relationships.duplicateDishSourceIds).toBe(0);
    expect(integrity.relationships.biDirectionalRelationVerified).toBe(true);
  }, 60_000);
});
