import { GoogleGenAI, ThinkingLevel } from "@google/genai";
import type { AgentUsageMetadata } from "@twiggy/shared-types";
import type { ZodType, ZodTypeDef } from "zod";
import type { GeminiConfig } from "./config.js";

export type LlmProviderErrorCode =
  | "MISSING_API_KEY"
  | "AUTH_ERROR"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "TRANSIENT_ERROR"
  | "INVALID_RESPONSE"
  | "PROVIDER_ERROR";

export class LlmProviderError extends Error {
  constructor(
    public readonly code: LlmProviderErrorCode,
    message: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "LlmProviderError";
  }
}

export interface GenerateStructuredRequest<T> {
  systemInstruction: string;
  userPrompt: string;
  schema: ZodType<T, ZodTypeDef, unknown>;
  temperature?: number;
  signal?: AbortSignal;
}

export interface GenerateTextRequest {
  systemInstruction: string;
  userPrompt: string;
  temperature?: number;
  signal?: AbortSignal;
}

export interface LlmResult<T> {
  data: T;
  usage: AgentUsageMetadata;
  latencyMs: number;
  model: string;
  usedFallback?: boolean;
}

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config: {
        systemInstruction?: string;
        temperature?: number;
        maxOutputTokens?: number;
        responseMimeType?: string;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
        abortSignal?: AbortSignal;
      };
    }): Promise<{
      text?: string;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
        totalTokenCount?: number;
      };
    }>;
    generateContentStream?(params: {
      model: string;
      contents: string;
      config: {
        systemInstruction?: string;
        temperature?: number;
        maxOutputTokens?: number;
        responseMimeType?: string;
        thinkingConfig?: { thinkingLevel: ThinkingLevel };
        abortSignal?: AbortSignal;
      };
    }): Promise<
      AsyncIterable<{
        text?: string;
        usageMetadata?: {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          totalTokenCount?: number;
        };
      }>
    >;
  };
}

export interface LlmProvider {
  readonly model: string;
  generateStructured<T>(request: GenerateStructuredRequest<T>): Promise<LlmResult<T>>;
  generateText(request: GenerateTextRequest): Promise<LlmResult<string>>;
  generateTextStream?(
    request: GenerateTextRequest,
  ): AsyncGenerator<string, LlmResult<string>, void>;
}

export interface GeminiProviderEvent {
  type: "attempt_failed" | "fallback_selected" | "request_succeeded";
  model: string;
  attempt: number;
  errorCode?: LlmProviderErrorCode;
  fallbackFrom?: string;
  latencyMs: number;
}

/**
 * Gemini 3.x+ general-use models ignore legacy sampling parameters (temperature, top_p, top_k)
 * and support `thinkingConfig.thinkingLevel` (low/medium/high; never minimal on 3.8-flash).
 */
export function isGemini3Model(modelId: string): boolean {
  return /^gemini-3/i.test(modelId.trim());
}

export function supportsExplicitLowThinking(modelId: string): boolean {
  return /^gemini-3\.(?:6|7|8)-flash$/i.test(modelId.trim());
}

function classifyProviderError(error: unknown): LlmProviderError {
  if (error instanceof LlmProviderError) {
    return error;
  }

  const errObj = error as {
    status?: number;
    code?: string | number;
    name?: string;
    message?: string;
  };
  const status = typeof errObj?.status === "number" ? errObj.status : undefined;
  const rawMessage =
    typeof errObj?.message === "string" ? errObj.message : "Unknown provider error";

  if (errObj?.name === "AbortError" || /aborted|timeout/i.test(rawMessage)) {
    return new LlmProviderError("TIMEOUT", "Gemini request timed out", true);
  }
  if (status === 401 || status === 403 || /api key|permission|unauthorized/i.test(rawMessage)) {
    // Never echo raw messages that could accidentally include key fragments.
    return new LlmProviderError("AUTH_ERROR", "Gemini authentication failed", false);
  }
  if (status === 429 || /rate limit|quota|resource exhausted/i.test(rawMessage)) {
    return new LlmProviderError("RATE_LIMITED", "Gemini rate limit exceeded", true);
  }
  if (status !== undefined && status >= 500 && status <= 599) {
    return new LlmProviderError("TRANSIENT_ERROR", `Gemini service unavailable (${status})`, true);
  }
  if (status !== undefined && status >= 400 && status < 500) {
    return new LlmProviderError("PROVIDER_ERROR", `Gemini rejected the request (${status})`, false);
  }
  if (/econnreset|enotfound|etimedout|fetch failed|network/i.test(rawMessage)) {
    return new LlmProviderError("TRANSIENT_ERROR", "Transient network error calling Gemini", true);
  }
  return new LlmProviderError("PROVIDER_ERROR", "Failed to call Gemini provider", false);
}

function computeBackoffMs(attempt: number, randomFn: () => number): number {
  const base = 250 * 2 ** attempt;
  const jitter = Math.floor(randomFn() * 150);
  return Math.min(base + jitter, 4_000);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractUsage(raw?: {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}): AgentUsageMetadata {
  return {
    ...(typeof raw?.promptTokenCount === "number" ? { promptTokens: raw.promptTokenCount } : {}),
    ...(typeof raw?.candidatesTokenCount === "number"
      ? { candidatesTokens: raw.candidatesTokenCount }
      : {}),
    ...(typeof raw?.totalTokenCount === "number" ? { totalTokens: raw.totalTokenCount } : {}),
  };
}

function stripMarkdownJsonFence(text: string): string {
  const trimmed = text.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match?.[1]?.trim() ?? trimmed;
}

export interface GeminiProviderOptions {
  client?: GeminiClientLike;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  onEvent?: (event: GeminiProviderEvent) => void;
}

/**
 * Official @google/genai provider wrapper with strict timeouts, bounded retries
 * (exponential backoff + jitter for transient/rate-limit/503/504 errors only),
 * explicit configurable fallback models (never on auth/4xx/schema failures),
 * safe error classification, and Zod response validation.
 */
export class GeminiProvider implements LlmProvider {
  public readonly model: string;
  private readonly fallbackModels: string[];
  private readonly config: GeminiConfig;
  private readonly client: GeminiClientLike | null;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly onEvent?: (event: GeminiProviderEvent) => void;

  constructor(config: GeminiConfig, options: GeminiProviderOptions = {}) {
    this.config = config;
    this.model = config.model;
    this.fallbackModels = (config.fallbackModels ?? []).filter((m) => m !== config.model);
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.onEvent = options.onEvent;

    if (options.client) {
      this.client = options.client;
    } else if (config.apiKey) {
      this.client = new GoogleGenAI({ apiKey: config.apiKey }) as unknown as GeminiClientLike;
    } else {
      this.client = null;
    }
  }

  private buildRequestConfig(
    modelId: string,
    params: {
      systemInstruction: string;
      temperature: number;
      responseMimeType?: string;
    },
    abortSignal: AbortSignal,
  ) {
    const useGemini3Rules = isGemini3Model(modelId);
    return {
      systemInstruction: params.systemInstruction,
      // Omit deprecated sampling parameters on Gemini 3.x+ models.
      ...(useGemini3Rules ? {} : { temperature: params.temperature }),
      maxOutputTokens: this.config.maxOutputTokens,
      ...(params.responseMimeType ? { responseMimeType: params.responseMimeType } : {}),
      ...(supportsExplicitLowThinking(modelId)
        ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
        : {}),
      abortSignal,
    };
  }

  private async invokeWithRetry(params: {
    systemInstruction: string;
    userPrompt: string;
    temperature: number;
    responseMimeType?: string;
    signal?: AbortSignal;
  }): Promise<{
    text: string;
    usage: AgentUsageMetadata;
    latencyMs: number;
    model: string;
    usedFallback: boolean;
  }> {
    if (!this.client) {
      throw new LlmProviderError(
        "MISSING_API_KEY",
        "GEMINI_API_KEY is not configured on the backend.",
        false,
      );
    }

    const candidates = [this.model, ...this.fallbackModels];
    const overallStartedAt = Date.now();
    let lastError: LlmProviderError | null = null;

    for (let modelIdx = 0; modelIdx < candidates.length; modelIdx += 1) {
      const activeModel = candidates[modelIdx]!;
      const usedFallback = modelIdx > 0;

      if (usedFallback) {
        this.onEvent?.({
          type: "fallback_selected",
          model: activeModel,
          fallbackFrom: candidates[modelIdx - 1],
          attempt: 1,
          latencyMs: Date.now() - overallStartedAt,
        });
      }

      for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
        if (params.signal?.aborted) {
          throw new LlmProviderError("TIMEOUT", "Request was cancelled", false);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
        const onExternalAbort = () => controller.abort();
        params.signal?.addEventListener("abort", onExternalAbort, { once: true });

        try {
          const response = await this.client.models.generateContent({
            model: activeModel,
            contents: params.userPrompt,
            config: this.buildRequestConfig(activeModel, params, controller.signal),
          });
          clearTimeout(timer);
          params.signal?.removeEventListener("abort", onExternalAbort);

          const text = response?.text;
          if (typeof text !== "string" || text.trim().length === 0) {
            throw new LlmProviderError(
              "INVALID_RESPONSE",
              "Gemini returned an empty response payload",
              false,
            );
          }

          const latencyMs = Date.now() - overallStartedAt;
          this.onEvent?.({
            type: "request_succeeded",
            model: activeModel,
            attempt: attempt + 1,
            latencyMs,
          });

          return {
            text: text.trim(),
            usage: extractUsage(response.usageMetadata),
            latencyMs,
            model: activeModel,
            usedFallback,
          };
        } catch (error) {
          clearTimeout(timer);
          params.signal?.removeEventListener("abort", onExternalAbort);
          if (params.signal?.aborted) {
            throw new LlmProviderError("TIMEOUT", "Request was cancelled", false);
          }
          const classified = classifyProviderError(error);
          lastError = classified;

          this.onEvent?.({
            type: "attempt_failed",
            model: activeModel,
            attempt: attempt + 1,
            errorCode: classified.code,
            latencyMs: Date.now() - overallStartedAt,
          });

          // Never retry or fall back on auth, permission, 4xx, or invalid-response errors.
          if (!classified.retryable) {
            throw classified;
          }

          if (attempt < this.config.maxRetries) {
            await this.sleep(computeBackoffMs(attempt, this.random));
          }
        }
      }
    }

    throw lastError ?? new LlmProviderError("PROVIDER_ERROR", "Gemini request failed", false);
  }

  async generateStructured<T>(request: GenerateStructuredRequest<T>): Promise<LlmResult<T>> {
    const raw = await this.invokeWithRetry({
      systemInstruction: request.systemInstruction,
      userPrompt: request.userPrompt,
      temperature: request.temperature ?? 0,
      responseMimeType: "application/json",
      signal: request.signal,
    });

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(stripMarkdownJsonFence(raw.text));
    } catch {
      throw new LlmProviderError(
        "INVALID_RESPONSE",
        "Gemini returned malformed JSON for structured output",
        false,
      );
    }

    const validated = request.schema.safeParse(parsedJson);
    if (!validated.success) {
      throw new LlmProviderError(
        "INVALID_RESPONSE",
        "Gemini structured output failed schema validation",
        false,
      );
    }

    return {
      data: validated.data,
      usage: raw.usage,
      latencyMs: raw.latencyMs,
      model: raw.model,
      usedFallback: raw.usedFallback,
    };
  }

  async generateText(request: GenerateTextRequest): Promise<LlmResult<string>> {
    const raw = await this.invokeWithRetry({
      systemInstruction: request.systemInstruction,
      userPrompt: request.userPrompt,
      temperature: request.temperature ?? 0.2,
      signal: request.signal,
    });
    return {
      data: raw.text,
      usage: raw.usage,
      latencyMs: raw.latencyMs,
      model: raw.model,
      usedFallback: raw.usedFallback,
    };
  }

  /**
   * Streams real text deltas directly from `@google/genai`'s `generateContentStream`.
   * Retries/falls back ONLY before any chunk is yielded so callers never see duplicated text.
   */
  async *generateTextStream(
    request: GenerateTextRequest,
  ): AsyncGenerator<string, LlmResult<string>, void> {
    if (!this.client) {
      throw new LlmProviderError(
        "MISSING_API_KEY",
        "GEMINI_API_KEY is not configured on the backend.",
        false,
      );
    }

    if (typeof this.client.models.generateContentStream !== "function") {
      const single = await this.generateText(request);
      yield single.data;
      return single;
    }

    const candidates = [this.model, ...this.fallbackModels];
    const overallStartedAt = Date.now();
    const params = {
      systemInstruction: request.systemInstruction,
      temperature: request.temperature ?? 0.2,
    };
    let lastError: LlmProviderError | null = null;

    for (let modelIdx = 0; modelIdx < candidates.length; modelIdx += 1) {
      const activeModel = candidates[modelIdx]!;
      const usedFallback = modelIdx > 0;

      if (usedFallback) {
        this.onEvent?.({
          type: "fallback_selected",
          model: activeModel,
          fallbackFrom: candidates[modelIdx - 1],
          attempt: 1,
          latencyMs: Date.now() - overallStartedAt,
        });
      }

      for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
        if (request.signal?.aborted) {
          throw new LlmProviderError("TIMEOUT", "Stream cancelled by caller", false);
        }

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
        const onExternalAbort = () => controller.abort();
        request.signal?.addEventListener("abort", onExternalAbort, { once: true });

        let emittedAnyChunk = false;
        let fullText = "";
        let lastUsage: AgentUsageMetadata = {};

        try {
          const stream = await this.client.models.generateContentStream({
            model: activeModel,
            contents: request.userPrompt,
            config: this.buildRequestConfig(activeModel, params, controller.signal),
          });

          for await (const chunk of stream) {
            if (request.signal?.aborted) {
              throw new LlmProviderError("TIMEOUT", "Stream cancelled by caller", false);
            }
            if (chunk?.usageMetadata) {
              lastUsage = extractUsage(chunk.usageMetadata);
            }
            const chunkText = chunk?.text;
            if (typeof chunkText === "string" && chunkText.length > 0) {
              emittedAnyChunk = true;
              fullText += chunkText;
              yield chunkText;
            }
          }

          clearTimeout(timer);
          request.signal?.removeEventListener("abort", onExternalAbort);

          const trimmed = fullText.trim();
          if (!trimmed) {
            throw new LlmProviderError(
              "INVALID_RESPONSE",
              "Gemini returned an empty stream payload",
              false,
            );
          }

          const latencyMs = Date.now() - overallStartedAt;
          this.onEvent?.({
            type: "request_succeeded",
            model: activeModel,
            attempt: attempt + 1,
            latencyMs,
          });

          return {
            data: trimmed,
            usage: lastUsage,
            latencyMs,
            model: activeModel,
            usedFallback,
          };
        } catch (error) {
          clearTimeout(timer);
          request.signal?.removeEventListener("abort", onExternalAbort);

          if (request.signal?.aborted) {
            throw new LlmProviderError("TIMEOUT", "Stream cancelled by caller", false);
          }

          const classified = classifyProviderError(error);
          lastError = classified;

          this.onEvent?.({
            type: "attempt_failed",
            model: activeModel,
            attempt: attempt + 1,
            errorCode: classified.code,
            latencyMs: Date.now() - overallStartedAt,
          });

          // Never retry after streaming has already yielded text chunks to avoid duplication.
          if (emittedAnyChunk || !classified.retryable) {
            throw classified;
          }

          if (attempt < this.config.maxRetries) {
            await this.sleep(computeBackoffMs(attempt, this.random));
          }
        }
      }
    }

    throw lastError ?? new LlmProviderError("PROVIDER_ERROR", "Gemini stream failed", false);
  }
}
