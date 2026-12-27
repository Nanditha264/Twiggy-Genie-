import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootEnvPath = path.resolve(__dirname, "../../../../.env");

dotenv.config({ path: repoRootEnvPath });
dotenv.config();

const mcpEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MCP_HOST: z.string().trim().min(1).optional(),
  MCP_PORT: z.coerce.number().int().min(1).max(65535).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).optional(),
  MCP_PATH: z.string().trim().startsWith("/").default("/mcp"),
  MCP_ALLOWED_ORIGINS: z.string().trim().optional(),
  CORS_ORIGIN: z.string().trim().optional(),
});

export type McpEnv = Omit<z.infer<typeof mcpEnvSchema>, "MCP_HOST" | "MCP_PORT"> & {
  MCP_HOST: string;
  MCP_PORT: number;
};

export function loadMcpEnv(): McpEnv {
  const result = mcpEnvSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid MCP server environment configuration:\n${formatted}`);
  }
  const data = result.data;
  return {
    ...data,
    // Bind to 0.0.0.0 in production containers/PaaS; keep loopback default for local dev.
    MCP_HOST: data.MCP_HOST ?? (data.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1"),
    // Respect platform-injected PORT (e.g. Render) when MCP_PORT is not explicitly overridden.
    MCP_PORT: data.MCP_PORT ?? data.PORT ?? 4100,
  };
}

export function getMcpAllowedOrigins(env: McpEnv): string[] {
  const raw = env.MCP_ALLOWED_ORIGINS ?? env.CORS_ORIGIN ?? "http://localhost:5173";
  return raw
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
}

/**
 * Validates mandatory MCP server configuration before accepting live production traffic.
 */
export function validateMcpProductionEnv(env: McpEnv): void {
  if (env.NODE_ENV !== "production") {
    return;
  }
  const issues: string[] = [];
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (
    !dbUrl ||
    dbUrl.includes("CHANGE_ME") ||
    dbUrl.includes("YOUR_PASSWORD") ||
    dbUrl.includes("placeholder")
  ) {
    issues.push("DATABASE_URL must be set to a valid PostgreSQL connection string in production.");
  }
  const jwtSecret = process.env.JWT_SECRET?.trim();
  if (!jwtSecret || jwtSecret.length < 32 || jwtSecret.includes("replace-with")) {
    issues.push(
      "JWT_SECRET must be configured with a secure random value of at least 32 characters.",
    );
  }
  const origins = getMcpAllowedOrigins(env);
  if (origins.length === 0 || origins.includes("*")) {
    issues.push(
      "MCP_ALLOWED_ORIGINS (or CORS_ORIGIN) must specify explicit origin(s) and must not contain '*' in production.",
    );
  }
  if (issues.length > 0) {
    throw new Error(
      `Invalid MCP production configuration:\n${issues.map((i) => `  - ${i}`).join("\n")}`,
    );
  }
}
