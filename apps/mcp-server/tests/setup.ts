import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

// Ensure integration tests route @twiggy/commerce-api's shared Prisma singleton
// exclusively to the dedicated test database (never the dev database).
const testDbUrl = process.env.TEST_DATABASE_URL?.trim();
if (
  process.env.NODE_ENV !== "production" &&
  testDbUrl &&
  !testDbUrl.includes("CHANGE_ME") &&
  !testDbUrl.includes("placeholder")
) {
  process.env.DATABASE_URL = testDbUrl;
}
