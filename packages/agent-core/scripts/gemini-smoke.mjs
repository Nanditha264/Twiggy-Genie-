import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI } from "@google/genai";
import { extractedIntentSchema } from "@twiggy/validation";
import {
  GeminiProvider,
  LlmProviderError,
  createEmptyConversationContext,
  extractIntent,
  loadGeminiConfig,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, "../../../.env");

// Smoke-test-only timeout (60s per attempt). Production GeminiProvider default stays 20s.
const SMOKE_MIN_TIMEOUT_MS = 60_000;

function loadRootEnv() {
  if (!fs.existsSync(rootEnvPath)) {
    return;
  }
  const lines = fs.readFileSync(rootEnvPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) {
      continue;
    }
    const idx = trimmed.indexOf("=");
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

function redactKey(text, apiKey) {
  if (!text) {
    return "";
  }
  return apiKey ? text.replaceAll(apiKey, "[REDACTED]") : text;
}

function classifySmokeError(error, capturedHttpStatus) {
  if (error instanceof LlmProviderError && error.code === "INVALID_RESPONSE") {
    return {
      category: "INVALID_STRUCTURED_OUTPUT",
      code: error.code,
      httpStatus: capturedHttpStatus,
      message: error.message,
    };
  }
  if (capturedHttpStatus === 401) {
    return {
      category: "AUTHENTICATION_ERROR",
      code: "AUTH_ERROR",
      httpStatus: 401,
      message: "Gemini API key was rejected (HTTP 401 Unauthorized).",
    };
  }
  if (capturedHttpStatus === 403) {
    return {
      category: "PERMISSION_DENIED",
      code: "AUTH_ERROR",
      httpStatus: 403,
      message: "Gemini API denied access for this key or project (HTTP 403 Forbidden).",
    };
  }
  if (capturedHttpStatus === 404) {
    return {
      category: "MODEL_NOT_FOUND",
      code: "MODEL_NOT_FOUND",
      httpStatus: 404,
      message: "Configured GEMINI_MODEL was not found or is unsupported (HTTP 404).",
    };
  }
  if (
    capturedHttpStatus === 429 ||
    (error instanceof LlmProviderError && error.code === "RATE_LIMITED")
  ) {
    return {
      category: "RATE_LIMITED",
      code: "RATE_LIMITED",
      httpStatus: capturedHttpStatus ?? 429,
      message: "Gemini rate limit or quota exceeded.",
    };
  }
  if (
    (typeof capturedHttpStatus === "number" && capturedHttpStatus >= 500) ||
    (error instanceof LlmProviderError && error.code === "TRANSIENT_ERROR")
  ) {
    return {
      category: "SERVICE_UNAVAILABLE",
      code: "TRANSIENT_ERROR",
      httpStatus: capturedHttpStatus,
      message:
        error instanceof LlmProviderError
          ? error.message
          : `Gemini service unavailable (HTTP ${capturedHttpStatus ?? "unknown"}).`,
    };
  }
  if (error instanceof LlmProviderError && error.code === "TIMEOUT") {
    return {
      category: "TIMEOUT",
      code: error.code,
      httpStatus: capturedHttpStatus,
      message: error.message,
    };
  }
  return {
    category: "PROVIDER_ERROR",
    code: error instanceof LlmProviderError ? error.code : "SMOKE_TEST_FAILED",
    httpStatus: capturedHttpStatus,
    message: error instanceof LlmProviderError ? error.message : "Live Gemini smoke test failed.",
  };
}

function sleepMs(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function main() {
  loadRootEnv();
  const config = loadGeminiConfig(process.env);
  const smokeTimeoutMs = Math.max(config.timeoutMs, SMOKE_MIN_TIMEOUT_MS);

  if (!config.apiKey) {
    console.error(
      JSON.stringify({
        status: "NOT_EXECUTED",
        category: "MISSING_API_KEY",
        model: config.model,
        fallbackModels: config.fallbackModels,
        timeoutPerAttemptMs: smokeTimeoutMs,
        reason:
          "GEMINI_API_KEY is not configured in environment or root .env. Set a real key to run the live Gemini smoke test.",
      }),
    );
    process.exitCode = 1;
    return;
  }

  // Keep per-model retry count bounded so primary+fallback complete quickly.
  const maxRetries = 1;
  const ai = new GoogleGenAI({
    apiKey: config.apiKey,
    httpOptions: { timeout: smokeTimeoutMs },
  });

  let attempts = 0;
  let lastHttpStatus;
  const attemptDiagnostics = [];

  const trackedClient = {
    models: {
      async generateContent(params) {
        attempts += 1;
        lastHttpStatus = undefined;
        const attemptStart = Date.now();
        try {
          const response = await ai.models.generateContent(params);
          attemptDiagnostics.push({
            attempt: attempts,
            model: params.model,
            elapsedMs: Date.now() - attemptStart,
            httpStatus: 200,
          });
          return response;
        } catch (err) {
          const errObj = err && typeof err === "object" ? err : {};
          const status = typeof errObj.status === "number" ? errObj.status : undefined;
          const causeObj =
            errObj.cause && typeof errObj.cause === "object" ? errObj.cause : undefined;
          lastHttpStatus = status;
          attemptDiagnostics.push({
            attempt: attempts,
            model: params.model,
            elapsedMs: Date.now() - attemptStart,
            abortedByCaller: Boolean(params.config?.abortSignal?.aborted),
            httpStatus: status ?? null,
            errorName: typeof errObj.name === "string" ? errObj.name : null,
            errorCode:
              typeof errObj.code === "string" || typeof errObj.code === "number"
                ? errObj.code
                : null,
            causeCode:
              typeof causeObj?.code === "string" || typeof causeObj?.code === "number"
                ? causeObj.code
                : null,
            detail: redactKey(String(errObj.message ?? ""), config.apiKey).slice(0, 180),
          });
          throw err;
        }
      },
    },
  };

  const provider = new GeminiProvider(
    { ...config, timeoutMs: smokeTimeoutMs, maxRetries },
    {
      client: trackedClient,
      sleep: (ms) => sleepMs(Math.max(ms, 500)),
    },
  );
  const startedAt = Date.now();

  try {
    const result = await extractIntent({
      provider,
      message: "Find spicy vegetarian food under ₹300 without peanuts.",
      userProfile: {
        city: "Bengaluru",
        diet: "veg",
        allergens: ["peanut"],
        defaultBudget: 300,
      },
      context: createEmptyConversationContext(),
    });

    const verified = extractedIntentSchema.safeParse(result.data);
    if (!verified.success) {
      throw new LlmProviderError(
        "INVALID_RESPONSE",
        "Smoke test response failed extractedIntentSchema validation",
        false,
      );
    }

    console.log(
      JSON.stringify({
        status: "PASSED",
        primaryModel: config.model,
        selectedModel: result.model,
        usedFallback: Boolean(result.usedFallback),
        timeoutPerAttemptMs: smokeTimeoutMs,
        attempts,
        latencyMs: Date.now() - startedAt,
        intentType: verified.data.intentType,
        usage: result.usage,
        attemptDiagnostics,
      }),
    );
  } catch (error) {
    const classified = classifySmokeError(error, lastHttpStatus);
    console.error(
      JSON.stringify({
        status: "FAILED",
        category: classified.category,
        code: classified.code,
        primaryModel: config.model,
        fallbackModels: config.fallbackModels,
        timeoutPerAttemptMs: smokeTimeoutMs,
        attempts,
        httpStatus: classified.httpStatus ?? null,
        latencyMs: Date.now() - startedAt,
        message: classified.message,
        attemptDiagnostics,
      }),
    );
    // Avoid process.exit(): on Windows Node.js v23 it can tear down libuv while
    // undici/TLS handles from a failed fetch are still closing (async.c line 76).
    process.exitCode = 1;
  }
}

await main();
