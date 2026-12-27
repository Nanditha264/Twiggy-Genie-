import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootEnvPath = path.resolve(__dirname, "../../../.env");

// Load monorepo root .env so Prisma CLI commands work with a single root .env file.
// Existing process environment variables are never overwritten.
dotenv.config({ path: repoRootEnvPath });
dotenv.config();

const require = createRequire(import.meta.url);
const prismaEntrypoint = require.resolve("prisma/build/index.js");
const args = process.argv.slice(2);

const result = spawnSync(process.execPath, [prismaEntrypoint, ...args], {
  stdio: "inherit",
  env: process.env,
});

if (result.error) {
  console.error("Failed to launch Prisma CLI:", result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
