import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import jwt from "jsonwebtoken";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { disconnectDatabase } from "../src/config/database.js";
import { issueAccessToken, verifyAccessToken } from "../src/modules/auth/token.service.js";
import { seedCatalog } from "../src/dataset/seed.js";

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

// Route app's lazy getPrismaClient() to the dedicated test database only.
if (isRunnable && testDbUrl) {
  process.env.DATABASE_URL = testDbUrl;
}

describe.skipIf(!isRunnable)(
  "Phase 3: Auth, User Profiles & Evaluation Token (live PostgreSQL)",
  () => {
    const prisma = new PrismaClient({
      datasources: testDbUrl ? { db: { url: testDbUrl } } : undefined,
    });
    const app = createApp();
    const createdUserIds: string[] = [];

    beforeAll(async () => {
      await prisma.$connect();
      // Ensure allergen master records exist in the test database (idempotent, non-destructive).
      const allergenCount = await prisma.allergen.count();
      if (allergenCount < 7) {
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

    function trackUser(id: string | undefined): void {
      if (id) {
        createdUserIds.push(id);
      }
    }

    describe("POST /api/auth/register", () => {
      it("registers a user with hashed password, normalized email, allergens, and JWT", async () => {
        const response = await request(app)
          .post("/api/auth/register")
          .send({
            name: "Phase Three User",
            email: "  Phase3.User@Example.COM ",
            password: "StrongPassword123!",
            city: "bengaluru",
            diet: "veg",
            allergens: ["Peanut", "dairy"],
            defaultBudget: 500,
          });

        expect(response.status).toBe(201);
        expect(response.body.success).toBe(true);
        const { user, token } = response.body.data;
        trackUser(user.id);

        expect(user.email).toBe("phase3.user@example.com");
        expect(user.city).toBe("Bengaluru");
        expect(user.diet).toBe("veg");
        expect(user.allergens).toEqual(["dairy", "peanut"]);
        expect(user.defaultBudget).toBe(500);
        expect(user).not.toHaveProperty("passwordHash");
        expect(user).not.toHaveProperty("password");
        expect(typeof token).toBe("string");

        const claims = verifyAccessToken(token);
        expect(claims.sub).toBe(user.id);
        expect(claims.tokenType).toBe("user");

        const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
        expect(dbUser).not.toBeNull();
        expect(dbUser?.passwordHash).not.toBe("StrongPassword123!");
        expect(dbUser?.passwordHash.startsWith("$2")).toBe(true);
        expect(dbUser?.isEvaluationUser).toBe(false);
      });

      it("rejects duplicate email with HTTP 409", async () => {
        const response = await request(app).post("/api/auth/register").send({
          name: "Duplicate User",
          email: "phase3.user@example.com",
          password: "StrongPassword123!",
          city: "Mumbai",
          diet: "nonveg",
          allergens: [],
        });

        expect(response.status).toBe(409);
        expect(response.body.success).toBe(false);
        expect(response.body.error.code).toBe("CONFLICT");
      });

      it("rejects invalid email, city, diet, budget, allergen, and missing fields", async () => {
        const badCases = [
          {
            name: "Bad Email",
            email: "not-an-email",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "veg",
            allergens: [],
          },
          {
            name: "Bad City",
            email: "city@example.com",
            password: "StrongPassword123!",
            city: "Atlantis",
            diet: "veg",
            allergens: [],
          },
          {
            name: "Bad Diet",
            email: "diet@example.com",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "vegan",
            allergens: [],
          },
          {
            name: "Short Pw",
            email: "pw@example.com",
            password: "123",
            city: "Delhi",
            diet: "veg",
            allergens: [],
          },
          {
            name: "Zero Budget",
            email: "b0@example.com",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "veg",
            allergens: [],
            defaultBudget: 0,
          },
          {
            name: "Neg Budget",
            email: "bn@example.com",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "veg",
            allergens: [],
            defaultBudget: -100,
          },
          {
            name: "Huge Budget",
            email: "bh@example.com",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "veg",
            allergens: [],
            defaultBudget: 500000,
          },
          {
            name: "Unknown Allergen",
            email: "alg@example.com",
            password: "StrongPassword123!",
            city: "Delhi",
            diet: "veg",
            allergens: ["kryptonite"],
          },
          { email: "missing-fields@example.com" },
        ];

        for (const payload of badCases) {
          const res = await request(app).post("/api/auth/register").send(payload);
          expect(res.status).toBe(400);
          expect(res.body.success).toBe(false);
        }
      });
    });

    describe("POST /api/auth/login & GET /api/auth/me", () => {
      it("logs in with valid credentials and returns safe profile + JWT", async () => {
        const res = await request(app).post("/api/auth/login").send({
          email: "PHASE3.USER@EXAMPLE.COM",
          password: "StrongPassword123!",
        });

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.user.email).toBe("phase3.user@example.com");
        expect(res.body.data.user).not.toHaveProperty("passwordHash");
        const claims = verifyAccessToken(res.body.data.token);
        expect(claims.sub).toBe(res.body.data.user.id);
      });

      it("returns the same generic 401 for wrong password and unknown email", async () => {
        const wrongPw = await request(app).post("/api/auth/login").send({
          email: "phase3.user@example.com",
          password: "WrongPassword999!",
        });
        const unknownEmail = await request(app).post("/api/auth/login").send({
          email: "nobody@example.com",
          password: "StrongPassword123!",
        });

        expect(wrongPw.status).toBe(401);
        expect(unknownEmail.status).toBe(401);
        expect(wrongPw.body.error.message).toBe(unknownEmail.body.error.message);
      });

      it("rejects invalid login payloads", async () => {
        const res = await request(app).post("/api/auth/login").send({ email: "bad" });
        expect(res.status).toBe(400);
      });

      it("enforces bearer JWT authentication on protected routes", async () => {
        const missing = await request(app).get("/api/auth/me");
        expect(missing.status).toBe(401);

        const malformed = await request(app)
          .get("/api/auth/me")
          .set("Authorization", "Token abc123");
        expect(malformed.status).toBe(401);

        const wrongSig = jwt.sign(
          { sub: "fake-user", tokenType: "user" },
          "wrong-secret-value-at-least-32-characters-long",
          { issuer: "twiggy-genie" },
        );
        const badSigRes = await request(app)
          .get("/api/auth/me")
          .set("Authorization", `Bearer ${wrongSig}`);
        expect(badSigRes.status).toBe(401);

        const expired = issueAccessToken({
          userId: "00000000-0000-0000-0000-000000000000",
          tokenType: "user",
          expiresIn: "-10s",
        });
        const expiredRes = await request(app)
          .get("/api/auth/me")
          .set("Authorization", `Bearer ${expired}`);
        expect(expiredRes.status).toBe(401);
        expect(expiredRes.body.error.message).toContain("expired");
      });

      it("handles stateless logout honestly", async () => {
        const login = await request(app).post("/api/auth/login").send({
          email: "phase3.user@example.com",
          password: "StrongPassword123!",
        });
        const token = login.body.data.token as string;

        const unauthLogout = await request(app).post("/api/auth/logout");
        expect(unauthLogout.status).toBe(401);

        const logout = await request(app)
          .post("/api/auth/logout")
          .set("Authorization", `Bearer ${token}`);
        expect(logout.status).toBe(200);
        expect(logout.body.data.tokenRevocation).toBe("stateless");
      });
    });

    describe("User Profile & Preferences (/api/users/me)", () => {
      it("allows retrieving, updating profile, managing allergens, and prevents protected-field tampering", async () => {
        const regA = await request(app)
          .post("/api/auth/register")
          .send({
            name: "Alice Profile",
            email: "alice.phase3@example.com",
            password: "StrongPassword123!",
            city: "Chennai",
            diet: "eggetarian",
            allergens: ["soy"],
            defaultBudget: 350,
          });
        const regB = await request(app)
          .post("/api/auth/register")
          .send({
            name: "Bob Profile",
            email: "bob.phase3@example.com",
            password: "StrongPassword123!",
            city: "Pune",
            diet: "nonveg",
            allergens: ["shellfish"],
            defaultBudget: 700,
          });
        const tokenA = regA.body.data.token as string;
        const userAId = regA.body.data.user.id as string;
        const userBId = regB.body.data.user.id as string;
        trackUser(userAId);
        trackUser(userBId);

        // Retrieve own profile
        const getMe = await request(app)
          .get("/api/users/me")
          .set("Authorization", `Bearer ${tokenA}`);
        expect(getMe.status).toBe(200);
        expect(getMe.body.data.user.id).toBe(userAId);
        expect(getMe.body.data.user.diet).toBe("eggetarian");

        // Prevent unauthorized access
        expect((await request(app).get("/api/users/me")).status).toBe(401);

        // Prevent protected field modification (mass assignment)
        for (const badBody of [
          { id: userBId },
          { passwordHash: "injected" },
          { isEvaluationUser: true },
          { createdAt: "2020-01-01T00:00:00Z" },
          { defaultBudget: -50 },
        ]) {
          const res = await request(app)
            .patch("/api/users/me")
            .set("Authorization", `Bearer ${tokenA}`)
            .send(badBody);
          expect(res.status).toBe(400);
        }

        // Update profile fields
        const patch = await request(app)
          .patch("/api/users/me")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ name: "Alice Updated", city: "Hyderabad", defaultBudget: 600 });
        expect(patch.status).toBe(200);
        expect(patch.body.data.user.name).toBe("Alice Updated");
        expect(patch.body.data.user.city).toBe("Hyderabad");
        expect(patch.body.data.user.defaultBudget).toBe(600);

        // Add allergens
        const addAlg = await request(app)
          .post("/api/users/me/allergens")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ allergens: ["peanut", "tree_nut"] });
        expect(addAlg.status).toBe(200);
        expect(addAlg.body.data.user.allergens).toEqual(["peanut", "soy", "tree_nut"]);

        // Remove allergen
        const delAlg = await request(app)
          .delete("/api/users/me/allergens/soy")
          .set("Authorization", `Bearer ${tokenA}`);
        expect(delAlg.status).toBe(200);
        expect(delAlg.body.data.user.allergens).toEqual(["peanut", "tree_nut"]);

        // Replace preferences transactionally
        const replace = await request(app)
          .put("/api/users/me/preferences")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ diet: "jain", allergens: ["dairy", "gluten"] });
        expect(replace.status).toBe(200);
        expect(replace.body.data.user.diet).toBe("jain");
        expect(replace.body.data.user.allergens).toEqual(["dairy", "gluten"]);

        // Invalid allergen rejected without partial mutation
        const badAlg = await request(app)
          .put("/api/users/me/preferences")
          .set("Authorization", `Bearer ${tokenA}`)
          .send({ diet: "nonveg", allergens: ["dairy", "unicorn_dust"] });
        expect(badAlg.status).toBe(400);

        const unchanged = await request(app)
          .get("/api/users/me")
          .set("Authorization", `Bearer ${tokenA}`);
        expect(unchanged.body.data.user.diet).toBe("jain");
        expect(unchanged.body.data.user.allergens).toEqual(["dairy", "gluten"]);

        // Confirm User B remains completely isolated
        const bobInDb = await prisma.user.findUnique({ where: { id: userBId } });
        expect(bobInDb?.name).toBe("Bob Profile");
        expect(bobInDb?.diet).toBe("nonveg");
      });
    });

    describe("POST /api/eval/token", () => {
      it("creates fresh users for all 4 diet types and returns exact { token } shape", async () => {
        const cases = [
          { diet: "veg", allergens: ["peanut", "dairy"], city: "  bengaluru ", budget: 500 },
          { diet: "jain", allergens: [], city: "Mumbai", budget: 450 },
          { diet: "eggetarian", allergens: ["soy"], city: "Delhi", budget: 350 },
          { diet: "nonveg", allergens: ["shellfish"], city: "Hyderabad", budget: 650 },
        ] as const;

        const seenUserIds = new Set<string>();
        const seenEmails = new Set<string>();

        for (const payload of cases) {
          const res = await request(app).post("/api/eval/token").send(payload);
          expect(res.status).toBe(201);
          expect(Object.keys(res.body)).toEqual(["token"]);
          expect(typeof res.body.token).toBe("string");

          const claims = verifyAccessToken(res.body.token);
          expect(claims.tokenType).toBe("eval");
          expect(seenUserIds.has(claims.sub)).toBe(false);
          seenUserIds.add(claims.sub);
          trackUser(claims.sub);

          const dbUser = await prisma.user.findUnique({
            where: { id: claims.sub },
            include: { allergens: { include: { allergen: true } } },
          });
          expect(dbUser).not.toBeNull();
          expect(dbUser?.isEvaluationUser).toBe(true);
          expect(dbUser?.diet).toBe(payload.diet);
          expect(Number(dbUser?.defaultBudget)).toBe(payload.budget);
          expect(seenEmails.has(dbUser!.email)).toBe(false);
          seenEmails.add(dbUser!.email);

          // Verify returned token authenticates standard middleware and matches DB profile
          const meRes = await request(app)
            .get("/api/auth/me")
            .set("Authorization", `Bearer ${res.body.token}`);
          expect(meRes.status).toBe(200);
          expect(meRes.body.data.user.id).toBe(claims.sub);
          expect(meRes.body.data.user.diet).toBe(payload.diet);
          expect(meRes.body.data.user.defaultBudget).toBe(payload.budget);
          expect(meRes.body.data.user.allergens).toEqual([...payload.allergens].sort());
        }

        // Calling twice with identical payloads MUST still create distinct users
        const dup1 = await request(app)
          .post("/api/eval/token")
          .send({ diet: "veg", allergens: ["peanut"], city: "Pune", budget: 300 });
        const dup2 = await request(app)
          .post("/api/eval/token")
          .send({ diet: "veg", allergens: ["peanut"], city: "Pune", budget: 300 });
        const id1 = verifyAccessToken(dup1.body.token).sub;
        const id2 = verifyAccessToken(dup2.body.token).sub;
        trackUser(id1);
        trackUser(id2);
        expect(id1).not.toBe(id2);
      }, 30_000);

      it("rejects unsupported city, invalid diet, invalid budget, unknown allergen, and missing fields", async () => {
        const badPayloads = [
          { diet: "veg", allergens: [], city: "Goa", budget: 500 },
          { diet: "keto", allergens: [], city: "Bengaluru", budget: 500 },
          { diet: "veg", allergens: [], city: "Bengaluru" },
          { diet: "veg", allergens: [], city: "Bengaluru", budget: null },
          { diet: "veg", allergens: [], city: "Bengaluru", budget: 0 },
          { diet: "veg", allergens: [], city: "Bengaluru", budget: -100 },
          { diet: "veg", allergens: [], city: "Bengaluru", budget: 500_000 },
          { diet: "veg", allergens: [], city: "Bengaluru", budget: "500" },
          { diet: "veg", allergens: ["unobtanium"], city: "Bengaluru", budget: 500 },
          { diet: "veg", city: "Bengaluru", budget: 500 },
          { allergens: [], city: "Bengaluru", budget: 500 },
        ];

        for (const payload of badPayloads) {
          const res = await request(app).post("/api/eval/token").send(payload);
          expect(res.status).toBe(400);
          expect(res.body.success).toBe(false);
        }
      });
    });
  },
);
