import { z } from "zod";

export const DEFAULT_GEMINI_MODEL = "gemini-3.8-flash";
export const DEFAULT_GEMINI_FALLBACK_MODELS = ["gemini-3.5-flash-lite"] as const;
export const DEFAULT_GEMINI_TIMEOUT_MS = 20_000;
export const DEFAULT_GEMINI_MAX_RETRIES = 2;
export const DEFAULT_GEMINI_MAX_OUTPUT_TOKENS = 1024;
export const DEFAULT_AGENT_MAX_TOOL_CALLS = 6;
export const DEFAULT_MCP_SERVER_URL = "http://127.0.0.1:4100/mcp";

export const geminiConfigSchema = z.object({
  apiKey: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).default(DEFAULT_GEMINI_MODEL),
  fallbackModels: z.array(z.string().trim().min(1)).default([...DEFAULT_GEMINI_FALLBACK_MODELS]),
  timeoutMs: z.coerce.number().int().min(1000).max(120_000).default(DEFAULT_GEMINI_TIMEOUT_MS),
  maxRetries: z.coerce.number().int().min(0).max(5).default(DEFAULT_GEMINI_MAX_RETRIES),
  maxOutputTokens: z.coerce
    .number()
    .int()
    .min(64)
    .max(8192)
    .default(DEFAULT_GEMINI_MAX_OUTPUT_TOKENS),
});

export type GeminiConfig = z.infer<typeof geminiConfigSchema>;

export const agentConfigSchema = z.object({
  maxToolCallsPerTurn: z.coerce.number().int().min(1).max(20).default(DEFAULT_AGENT_MAX_TOOL_CALLS),
  mcpServerUrl: z.string().trim().url().default(DEFAULT_MCP_SERVER_URL),
});

export type AgentConfig = z.infer<typeof agentConfigSchema>;

export function parseFallbackModels(raw: string | undefined, primaryModel: string): string[] {
  if (raw === undefined) {
    return DEFAULT_GEMINI_FALLBACK_MODELS.filter((m) => m !== primaryModel);
  }
  const seen = new Set<string>([primaryModel]);
  const list: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      list.push(trimmed);
    }
  }
  return list;
}

export function loadGeminiConfig(source: NodeJS.ProcessEnv = process.env): GeminiConfig {
  const rawKey = source.GEMINI_API_KEY?.trim();
  const isPlaceholder = !rawKey || rawKey.includes("replace-with") || rawKey.includes("CHANGE_ME");
  const primaryModel = source.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return geminiConfigSchema.parse({
    apiKey: isPlaceholder ? undefined : rawKey,
    model: primaryModel,
    fallbackModels: parseFallbackModels(source.GEMINI_FALLBACK_MODELS, primaryModel),
    timeoutMs: source.GEMINI_TIMEOUT_MS || DEFAULT_GEMINI_TIMEOUT_MS,
    maxRetries: source.GEMINI_MAX_RETRIES ?? DEFAULT_GEMINI_MAX_RETRIES,
    maxOutputTokens: source.GEMINI_MAX_OUTPUT_TOKENS || DEFAULT_GEMINI_MAX_OUTPUT_TOKENS,
  });
}

export function loadAgentConfig(source: NodeJS.ProcessEnv = process.env): AgentConfig {
  return agentConfigSchema.parse({
    maxToolCallsPerTurn: source.AGENT_MAX_TOOL_CALLS || DEFAULT_AGENT_MAX_TOOL_CALLS,
    mcpServerUrl: source.MCP_SERVER_URL?.trim() || DEFAULT_MCP_SERVER_URL,
  });
}
