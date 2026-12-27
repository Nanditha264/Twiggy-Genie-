import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootEnvPath = path.resolve(__dirname, "../../../../.env");

// Load monorepo root .env if present (never overrides already-set process env vars).
dotenv.config({ path: repoRootEnvPath });
dotenv.config();

const logLevels = ["debug", "info", "warn", "error"] as const;

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(logLevels).default("info"),
  CORS_ORIGIN: z.string().trim().min(1).default("http://localhost:5173"),
  DATABASE_URL: z.string().trim().optional(),
  TEST_DATABASE_URL: z.string().trim().optional(),
  JWT_SECRET: z.string().trim().optional(),
  JWT_EXPIRES_IN: z.string().trim().min(1).default("24h"),
  ORDER_HIGH_VALUE_THRESHOLD_INR: z.coerce.number().finite().positive().default(2000),
  CONFIRMATION_EXPIRY_MINUTES: z.coerce.number().int().min(1).max(60).default(5),
  ORDER_SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(1000).max(300_000).default(15_000),
  GEMINI_API_KEY: z.string().trim().optional(),
  GEMINI_MODEL: z.string().trim().min(1).default("gemini-3.8-flash"),
  GEMINI_FALLBACK_MODELS: z.string().trim().optional(),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  GEMINI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),
  GEMINI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(8192).default(1024),
  AGENT_MAX_TOOL_CALLS: z.coerce.number().int().min(1).max(20).default(6),
  MCP_SERVER_URL: z.string().trim().url().default("http://127.0.0.1:4100/mcp"),
});

export type AppEnv = z.infer<typeof envSchema>;

function parseEnv(): AppEnv {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid Commerce API environment configuration:\n${formatted}`);
  }
  return result.data;
}

export const env: AppEnv = parseEnv();

/**
 * Returns the validated JWT signing secret from environment configuration.
 * Never falls back to a hardcoded default secret.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim() ?? env.JWT_SECRET;
  if (!secret || secret.length < 32 || secret.includes("replace-with")) {
    throw new Error(
      "JWT_SECRET must be configured with a secure random value of at least 32 characters.",
    );
  }
  return secret;
}

export function getJwtExpiresIn(): string {
  return process.env.JWT_EXPIRES_IN?.trim() || env.JWT_EXPIRES_IN;
}

export function getAllowedOrigins(): string[] {
  return env.CORS_ORIGIN.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Validates mandatory server configuration before accepting live production traffic.
 * Called from `server.ts` startup (never on passive module import during tests).
 */
export function validateProductionEnv(targetEnv: AppEnv = env): void {
  if (targetEnv.NODE_ENV !== "production") {
    return;
  }
  const issues: string[] = [];
  const dbUrl = process.env.DATABASE_URL?.trim() ?? targetEnv.DATABASE_URL;
  if (
    !dbUrl ||
    dbUrl.includes("CHANGE_ME") ||
    dbUrl.includes("YOUR_PASSWORD") ||
    dbUrl.includes("placeholder")
  ) {
    issues.push("DATABASE_URL must be set to a valid PostgreSQL connection string in production.");
  }
  try {
    getJwtSecret();
  } catch (error) {
    issues.push(error instanceof Error ? error.message : "JWT_SECRET is invalid.");
  }
  const origins = getAllowedOrigins();
  if (origins.length === 0 || origins.includes("*")) {
    issues.push(
      "CORS_ORIGIN must specify explicit origin(s) and must not contain '*' in production.",
    );
  }
  if (issues.length > 0) {
    throw new Error(
      `Invalid production configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`,
    );
  }
}
