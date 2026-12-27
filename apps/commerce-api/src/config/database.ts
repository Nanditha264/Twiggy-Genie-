import { PrismaClient } from "@prisma/client";
import { env } from "./env.js";

let prismaInstance: PrismaClient | null = null;

export function isDatabaseConfigured(): boolean {
  return Boolean(env.DATABASE_URL && env.DATABASE_URL.trim().length > 0);
}

/**
 * Returns a lazy singleton PrismaClient.
 * Models and runtime queries are introduced in Phase 2.
 */
export function getPrismaClient(): PrismaClient {
  if (!isDatabaseConfigured()) {
    throw new Error(
      "DATABASE_URL is not configured. Copy .env.example to .env and set your PostgreSQL connection string.",
    );
  }
  if (!prismaInstance) {
    prismaInstance = new PrismaClient({
      log: env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
    });
  }
  return prismaInstance;
}

export async function disconnectDatabase(): Promise<void> {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
    prismaInstance = null;
  }
}
