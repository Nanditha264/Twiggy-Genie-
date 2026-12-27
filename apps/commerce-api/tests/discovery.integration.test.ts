import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { disconnectDatabase } from "../src/config/database.js";
import { seedCatalog } from "../src/dataset/seed.js";
import { verifyAccessToken } from "../src/modules/auth/token.service.js";
import { isDishCompatibleWithDiet } from "../src/utils/diet.js";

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

describe.skipIf(!isRunnable)("Phase 4: Commerce Discovery API (live PostgreSQL)", () => {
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

  describe("Restaurant listing, search & details", () => {
    it("lists restaurants filtered by city without mixing cities and returns pagination metadata", async () => {
      const res = await request(app).get("/api/restaurants?city=Bengaluru&limit=10&page=1");
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.pagination).toEqual({
        page: 1,
        limit: 10,
        total: 20,
        totalPages: 2,
      });
      expect(res.body.data).toHaveLength(10);
      for (const r of res.body.data) {
        expect(r.city).toBe("Bengaluru");
        expect(typeof r.eta.totalEtaMinutes).toBe("number");
        expect(r.eta.coordinateSource).toBe("city_default");
      }
      // Open restaurants prioritized first
      expect(res.body.data[0].isOpen).toBe(true);
    });

    it("supports cuisine, minRating, maxPriceBand, isOpen, keyword, sorting", async () => {
      const closedRes = await request(app).get("/api/restaurants?city=Bengaluru&isOpen=false");
      expect(closedRes.status).toBe(200);
      expect(closedRes.body.pagination.total).toBe(2);
      for (const r of closedRes.body.data) {
        expect(r.isOpen).toBe(false);
      }

      const filtered = await request(app).get(
        "/api/restaurants?city=Bengaluru&minRating=4.0&maxPriceBand=2&sortBy=rating&sortOrder=desc",
      );
      expect(filtered.status).toBe(200);
      for (const r of filtered.body.data) {
        expect(r.rating).toBeGreaterThanOrEqual(4.0);
        expect(r.priceBand).toBeLessThanOrEqual(2);
      }

      const keyword = await request(app).get("/api/restaurants/search?city=Bengaluru&keyword=Dosa");
      expect(keyword.status).toBe(200);
      expect(keyword.body.data.length).toBeGreaterThan(0);

      // Strict exclusive upper bound + spicy veg filter (excludes 4.0 and zero-spicy Desserts)
      const belowFourSpicy = await request(app).get(
        "/api/restaurants/search?city=Bengaluru&diet=veg&maxRating=4&maxRatingExclusive=true&minSpice=4&openOnly=true&sortBy=rating&sortOrder=desc&limit=10",
      );
      expect(belowFourSpicy.status).toBe(200);
      expect(belowFourSpicy.body.data.length).toBeGreaterThanOrEqual(5);
      for (const r of belowFourSpicy.body.data) {
        expect(r.city).toBe("Bengaluru");
        expect(r.isOpen).toBe(true);
        expect(r.rating).toBeLessThan(4);
        expect(r.cuisine).not.toBe("Desserts");
      }
      expect(belowFourSpicy.body.data.map((r: { sourceId: string }) => r.sourceId)).not.toContain(
        "R055",
      );
    });

    it("filters restaurants by maxEta using deterministic ETA", async () => {
      const res = await request(app).get(
        "/api/restaurants/search?city=Bengaluru&maxEta=35&sortBy=eta&sortOrder=asc",
      );
      expect(res.status).toBe(200);
      for (const r of res.body.data) {
        expect(r.eta.totalEtaMinutes).toBeLessThanOrEqual(35);
      }
      // Ensure ascending ETA ordering among open restaurants
      const etas = res.body.data.map(
        (r: { eta: { totalEtaMinutes: number } }) => r.eta.totalEtaMinutes,
      );
      expect(etas).toEqual([...etas].sort((a, b) => a - b));
    });

    it("returns restaurant detail for R001 and 404 for unknown restaurant", async () => {
      const detail = await request(app).get("/api/restaurants/R001");
      expect(detail.status).toBe(200);
      expect(detail.body.data.sourceId).toBe("R001");
      expect(detail.body.data.dishCount).toBe(25);
      expect(detail.body.data.eta.totalEtaMinutes).toBeGreaterThan(0);

      const missing = await request(app).get("/api/restaurants/R9999");
      expect(missing.status).toBe(404);
      expect(missing.body.error.code).toBe("NOT_FOUND");
    });

    it("rejects unknown query params and malformed values with 400", async () => {
      const badQueries = [
        "/api/restaurants?unknownParam=1",
        "/api/restaurants?city=Atlantis",
        "/api/restaurants?limit=500",
        "/api/restaurants/search?allergens=unobtanium",
        "/api/dishes/search?minPrice=500&maxPrice=100",
        "/api/dishes/search?minSpice=4&maxSpice=1",
      ];
      for (const url of badQueries) {
        const res = await request(app).get(url);
        expect(res.status).toBe(400);
      }
    });
  });

  describe("Menus, dish search, dietary & allergen safety", () => {
    it("retrieves R001 menu with 25 dishes and supports spice_level = 0", async () => {
      const menu = await request(app).get("/api/restaurants/R001/menu?limit=50");
      expect(menu.status).toBe(200);
      expect(menu.body.pagination.total).toBe(25);
      for (const d of menu.body.data) {
        expect(d.restaurantSourceId).toBe("R001");
        expect(Array.isArray(d.allergens)).toBe(true);
      }

      const zeroSpice = await request(app).get(
        "/api/dishes/search?spiceLevel=0&limit=100&openOnly=false",
      );
      expect(zeroSpice.status).toBe(200);
      expect(zeroSpice.body.pagination.total).toBe(430);
      for (const d of zeroSpice.body.data) {
        expect(d.spiceLevel).toBe(0);
      }
    });

    it("enforces all 4 dietary rules in global dish search", async () => {
      for (const diet of ["veg", "eggetarian", "nonveg", "jain"] as const) {
        const res = await request(app).get(
          `/api/dishes/search?city=Bengaluru&diet=${diet}&limit=100`,
        );
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBeGreaterThan(0);
        for (const dish of res.body.data) {
          expect(isDishCompatibleWithDiet(diet, dish)).toBe(true);
        }
      }
    });

    it("retrieves dish detail for D0001 and 404 for unknown dish", async () => {
      const res = await request(app).get("/api/dishes/D0001");
      expect(res.status).toBe(200);
      expect(res.body.data.sourceId).toBe("D0001");
      expect(res.body.data.restaurant.sourceId).toBe("R001");
      expect(Array.isArray(res.body.data.allergens)).toBe(true);

      const missing = await request(app).get("/api/dishes/D99999");
      expect(missing.status).toBe(404);
    });

    it("requires auth on /api/restaurants/recommended and rejects invalid JWT", async () => {
      expect((await request(app).get("/api/restaurants/recommended")).status).toBe(401);
      expect(
        (
          await request(app)
            .get("/api/restaurants/recommended")
            .set("Authorization", "Bearer invalid.jwt.token")
        ).status,
      ).toBe(401);
    });

    it("prevents authenticated user from weakening stored diet, allergens, or budget", async () => {
      const token = await createEvalToken({
        diet: "jain",
        allergens: ["peanut", "dairy"],
        city: "Bengaluru",
        budget: 300,
      });

      // Attempt to weaken diet to nonveg and pass empty allergens + higher budget
      const dishRes = await request(app)
        .get("/api/dishes/search?diet=nonveg&allergens=&maxPrice=1000&limit=100")
        .set("Authorization", `Bearer ${token}`);

      expect(dishRes.status).toBe(200);
      expect(dishRes.body.data.length).toBeGreaterThan(0);
      for (const dish of dishRes.body.data) {
        expect(dish.restaurantCity).toBe("Bengaluru");
        expect(dish.vegType).toBe("veg");
        expect(dish.jainFriendly).toBe(true);
        expect(dish.allergens).not.toContain("peanut");
        expect(dish.allergens).not.toContain("dairy");
        expect(dish.price).toBeLessThanOrEqual(300);
      }

      // Stricter explicit budget (180) narrows further below user's 300 budget
      const stricterRes = await request(app)
        .get("/api/dishes/search?maxPrice=180&limit=50")
        .set("Authorization", `Bearer ${token}`);
      expect(stricterRes.status).toBe(200);
      for (const dish of stricterRes.body.data) {
        expect(dish.price).toBeLessThanOrEqual(180);
      }

      // Personalized recommended restaurants enforce actual menu eligibility
      const recRes = await request(app)
        .get("/api/restaurants/recommended")
        .set("Authorization", `Bearer ${token}`);
      expect(recRes.status).toBe(200);
      for (const r of recRes.body.data) {
        expect(r.city).toBe("Bengaluru");
        expect(r.isOpen).toBe(true);
        expect(r.matchingDishCount).toBeGreaterThan(0);
        expect(r.minMatchingDishPrice).toBeLessThanOrEqual(300);
      }
    }, 30_000);
  });
});
